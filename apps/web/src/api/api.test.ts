/**
 * This app's reading of the API, against the API itself: every schema here is parsed from a real
 * answer, so a change on either side that the other does not follow fails in this file.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createTestApp, newBoxKey, TEST_PASSWORD, type TestApp } from "@tinbox/api/testing";
import {
  bookCampaign,
  changeAdvertiser,
  changePlacement,
  dropSpot,
  makeAdvertiser,
  makeSector,
  placeSpot,
  readAdsBook,
  readBreaks,
  readBreaksFrom,
  removeCampaign,
  saveCampaign,
  saveSpot,
  takeOutPlacement,
} from "./ads.ts";
import { readBulletins, readEditions, readSourceNow, sendBulletin } from "./bulletins.ts";
import { isApiError, isSignedOut, type ApiError } from "./client.ts";
import { acceptInvitation, readInvitation } from "./invitations.ts";
import {
  changeItem,
  makeItem,
  readAttributes,
  readAudioCheck,
  readCategories,
  readDayParts,
  readItem,
  readItems,
  sendItemAudio,
} from "./library.ts";
import {
  acknowledgeAlert,
  readAlert,
  readAlertHistory,
  readMonitoring,
  readRecipients,
  writeRecipients,
} from "./monitoring.ts";
import { changeFeed, makeFeed, readFeeds } from "./feeds.ts";
import { readLog, readQuality, searchLog } from "./log.ts";
import { readOnAir } from "./on-air.ts";
import { readOrg } from "./orgs.ts";
import { changeMember, invite, readInvitations, readMembers, removeMember, takeBackInvitation } from "./people.ts";
import {
  changeBreakType,
  makeBreakType,
  makeClock,
  makeDay,
  readPool,
  readProgramme,
  removeDay,
  removeSpecialDay,
  saveClock,
  saveDay,
  saveRules,
  saveSpecialDay,
  saveWeek,
} from "./programme.ts";
import { readPlayoutSettings, savePlayoutSettings } from "./playout.ts";
import { makeAdSource, readAdSources, readSourceDays, saveAdSource, sendSourceDay } from "./ad-sources.ts";
import {
  dayRows,
  mappingRows,
  problemWords,
  receivedWords,
  sourceBodyOf,
  typedSourceOf,
  withBreak,
} from "../lib/ad-source-words.ts";
import {
  emergencyChoices,
  isPlayoutChanged,
  playoutOf,
  playoutProblems,
  playoutRows,
  typedPlayoutOf,
} from "../lib/playout-words.ts";
import {
  addEntry,
  changeEntry,
  generateDay,
  readScheduleDay,
  regenerateHour,
  takeOutEntry,
  type Schedule,
} from "./schedule.ts";
import {
  NEW_SECTOR,
  advertiserBodyOf,
  advertiserChange,
  advertiserProblems,
  advertiserSavingWords,
  awayAdvertiserWords,
  blankAdvertiser,
  isAdvertiserChanged,
  newSectorHint,
  sectorAsked,
  typedAdvertiserOf,
} from "../lib/advertiser-form-words.ts";
import {
  awayTypeWords,
  blankBreakType,
  breakTypeChange,
  breakTypeProblems,
  limitNote,
  newBreakTypeOf,
  tuneOf,
  typedBreakTypeOf,
  withPosition,
} from "../lib/break-type-form-words.ts";
import {
  awayFeedWords,
  blankFeed,
  clocksWith,
  feedChange,
  feedProblems,
  feedRefusedWords,
  newFeedOf,
  passwordStanding,
  typedFeedOf,
  type TypedFeed,
} from "../lib/feed-form-words.ts";
import {
  breakColumns,
  breakHeading,
  breakNotes,
  breakRows,
  chosenBreak,
  clientsWords,
  dayStats,
  emptyWords,
  filledWords,
  roomWords,
  shownBreaks,
  spotLines,
  standingWords,
} from "../lib/ad-words.ts";
import {
  clientLine,
  clientRows,
  clientShowCounts,
  clientSpotRows,
  clientState,
  clientStats,
  clientsOf,
} from "../lib/advertiser-words.ts";
import {
  blankCampaign,
  bodyOfCampaign,
  campaignBodyOf,
  campaignProblems,
  canRemove,
  cancelWords,
  changeRefused,
  clientChoices,
  isCampaignChanged,
  planningWords,
  runSaid,
  sharesOf,
  spotsSaid,
  typedCampaignOf,
  withSpot,
} from "../lib/campaign-form-words.ts";
import {
  apartWords,
  bookStats,
  campaignLine,
  campaignNotes,
  campaignRows,
  campaignsAt,
  clientWords,
  dateWords,
  elsewhereWords,
  mondayOf,
  namesOf,
  playCounts,
  ruleDetail,
  rulesAt,
  runsWords,
  showCounts,
  spotRows,
  stateOf,
  weekAsked,
  weekGrid,
  weekWords,
} from "../lib/campaign-words.ts";
import { clockSetups, setupNotes, setupStats, sourceRows, typeRows } from "../lib/break-setup-words.ts";
import { actsOf, askWords, boxesWords, listedBoxes, setupWords } from "../lib/box-words.ts";
import {
  addRefused,
  aWeekSaid,
  blankRule,
  breakChoices,
  breakHours,
  isRuleChanged,
  noBreakSaid,
  ruleBodyOf,
  ruleProblems,
  typedRuleOf,
  withBreakType,
  withHour,
  withRule,
  withoutRule,
} from "../lib/rule-form-words.ts";
import {
  againNote,
  againOf,
  blankStanding,
  changeProblem,
  emailSaid,
  mayWords,
  peopleWords,
  roleLines,
  sentOf,
  standingOf,
  withRole,
} from "../lib/people-words.ts";
import {
  addressWords,
  askedWords,
  blankDevice,
  deviceChange,
  deviceProblems,
  devicesWords,
  newDeviceOf,
  readsWords,
  startsOver,
  typedOf,
  unreadWords,
} from "../lib/device-words.ts";
import {
  awayWords as clockAwayWords,
  blankClock,
  bodyOf,
  clockProblems,
  hasClockProblems,
  isChanged,
  nameRefused,
  namedOf,
  namesWith,
  sketchOf,
  typedOf as typedClockOf,
  uncountedPools,
  withChange,
  withMove,
  withPlace,
} from "../lib/clock-form-words.ts";
import {
  chosenClock,
  clockNotes,
  clockRows,
  clockStats,
  fillsWords,
  hoursAWeek,
  hoursWithoutClock,
  pastTheHour,
  playsWords,
  rowLengthWords,
  ruleRows,
  runWords,
  specialDayRows,
  templateUseWords,
  templateWords,
  weekDays,
} from "../lib/clock-words.ts";
import {
  airingWords,
  arrivedWords,
  checkWords,
  chosenFeed,
  dayWords as airingsWords,
  feedLight,
  feedLine,
  fileProblem,
  hasAired,
  lookedWords,
  ruleLines,
  sendRefusedWords,
  sentWords,
  standingWords as nextAiringWords,
} from "../lib/bulletin-words.ts";
import {
  askedOf,
  categoryTree,
  codingWords,
  cueRows,
  cuesPastFileWords,
  itemsAsked,
  loudnessWords as lufsWords,
  offAirWords,
  qualityOf,
} from "../lib/library-words.ts";
import { entryActsOf, swapItemOf, swapNotes, swapOf, swapProblem } from "../lib/entry-change-words.ts";
import {
  addNotes,
  addOf,
  addOutcome,
  addProblems,
  addSaid,
  moveOf as entryMoveOf,
  moveOutcome,
  moveSaid,
  outOutcome,
  placeChoices as hourPlaces,
  standsAfter,
  takeOutAsked,
} from "../lib/entry-place-words.ts";
import { pickerAsked, resultLine } from "../lib/item-picker-words.ts";
import {
  LAST,
  actsOf as spotActs,
  addressOf,
  blankPlacement,
  breakId as breakKeyOf,
  campaignsFor,
  hasPlace,
  isOpen,
  moveOf,
  moveProblem,
  moveSaying,
  moveTargets,
  newPlacementOf,
  placeChoices,
  placedItemOf,
  placementProblem,
  unlockAsked,
  withItem,
} from "../lib/placement-words.ts";
import { clockTime, wallClock } from "../lib/clock.ts";
import {
  foundRows,
  foundWords,
  itemSaid,
  logSearchAsked,
  nothingFoundWords,
  type SearchAsked,
} from "../lib/log-search-words.ts";
import {
  chosenLogHour,
  daySaid,
  emptyWords as emptyLogWords,
  gapsOf,
  hourFigures,
  hourNotes as logNotes,
  hourSaid,
  logHours,
  logParts,
  logRows,
  playMarks,
  playTitle,
  startedHours,
} from "../lib/log-words.ts";
import {
  listedWords,
  nothingJudgedWords,
  periodFrom,
  qualityDayRows,
  qualityEvents,
  qualityFigures,
  reachWords,
  toLookAt,
  verdictOf,
} from "../lib/quality-words.ts";
import { artistWords, kindWords, lengthWords, progressOf, remainingWords, stateWords } from "../lib/on-air-words.ts";
import { chosenOf, choicesOf, defaultWords, savingWords, toldWords, withChoice } from "../lib/recipient-words.ts";
import { isRulesChanged, rulesOf, rulesProblems, shownRules, typedRulesOf } from "../lib/rules-form-words.ts";
import {
  canTakeAway,
  isVoiceChanged,
  movesFromWords,
  spotItemOf,
  spotProblems,
  takeAwayWords,
  voiceHint,
  voiceOf,
} from "../lib/spot-form-words.ts";
import {
  clockWords as hourClockWords,
  dayFrom,
  dayWords,
  hourNotes,
  hourSpanWords,
  hourStats,
  keyedHours,
  planRows,
  todayAt,
} from "../lib/schedule-words.ts";
import { addressProblem, streamChange, streamsWords, unheardWords } from "../lib/stream-words.ts";
import { isPicked, whyTitle, whyWords, type WhyWords } from "../lib/why-words.ts";
import { alertsAbout, clockWords, formatWords, freeWords, loudnessWords, streamWords } from "../lib/system-words.ts";
import {
  SAID_ACTIONS,
  TRAIL_KINDS,
  TRAIL_PAGE,
  changesOf,
  keptWords,
  shownWords,
  trailAsk,
  trailAskedOf,
  trailMoment,
  whatWords,
  whereWords,
  whoWords,
} from "../lib/trail-words.ts";
import {
  blankDay,
  clockChoices,
  dayBodyOf,
  dayProblems,
  daySavingWords,
  isDayChanged,
  isDayFree,
  isWeekChanged,
  removeDayWords,
  removeSpecialWords,
  specialChoiceHint,
  specialDateHint,
  specialOf,
  specialProblems,
  typedDayOf,
  typedWeekOf,
  weekBodyOf,
  whoPlaysWords,
  withStretch,
  withStretchChange,
  withWeekday,
} from "../lib/week-form-words.ts";
import { errorWords, issueWords } from "../lib/words.ts";
import {
  asksForCues,
  audioRefusedWords,
  cuesAsked,
  cuesWords,
  givenWords,
  sendWords,
} from "../lib/item-audio-words.ts";
import {
  awayWords,
  blankItem,
  cueProblems,
  cuesChange,
  itemChange,
  itemProblems,
  newItemOf,
  saidOf,
  typedCuesOf,
  typedOf as typedItemOf,
  type TypedItem,
} from "../lib/item-form-words.ts";
import {
  addAds,
  addBreakSetup,
  addBulletins,
  addLibraryChoices,
  addProgramme,
  addStudio,
  boxComesBack,
  boxFallsSilent,
  boxPlaysAfterAnOutage,
  boxPlaysTo,
  boxTells,
  look,
  lookAtFeeds,
  mailGoesOut,
  makeScene,
  sourceGives,
  streamIsHeard,
  streamsSound,
  studioRunsFor,
  untilMinute,
  type Programme,
  type Scene,
} from "../testing/scene.ts";
import { askForPasswordReset, choosePassword, PASSWORD_MIN, readMe, RESET_PATH, signIn, signOut } from "./session.ts";
import {
  changeBox,
  changeDevice,
  changeStream,
  dropDevice,
  dropStream,
  listenToStream,
  makeBox,
  makeDevice,
  makeStream,
  newBoxCode,
  readBoxes,
  readDevices,
  readDrivers,
  readStreams,
  revokeBox,
} from "./system.ts";
import { browser } from "../testing/browser.ts";
import { readTrail, type TrailEntry } from "./trail.ts";
import { proofFileAddress, readFill, readProof, type Proof } from "./ad-reports.ts";
import {
  airedWords,
  fillDayRows,
  fillHours,
  fillTotals,
  fillTypeRows,
  logWords,
  monthAsked,
  monthDays,
  monthFrom,
  monthOf,
  proofRows,
  usedWords,
} from "../lib/report-words.ts";

/** The second of a list that must have one. */
function secondOf<T>(list: readonly T[]): T {
  const [, found] = list;
  if (found === undefined) throw new Error("the list has no second entry");
  return found;
}

const failure = async (run: Promise<unknown>): Promise<ApiError> => {
  const error: unknown = await run.then(
    () => null,
    (thrown: unknown) => thrown,
  );
  if (!isApiError(error)) throw new Error(`expected an ApiError, got ${String(error)}`);
  return error;
};

/** The badges of one entry, in the answer to a change: the one hour as it is afterwards. */
const checksIn = (entry: { id: string }, of: Schedule): string[] => {
  const [shown] = of.hours;
  if (shown === undefined) throw new Error("the answer has its hour");
  return (planRows(shown, of).find((row) => row.id === entry.id)?.checks ?? []).map((check) => check.word);
};

/** What the quality report says of a fixed start that did not come, and of a bulletin that did not air. */
const didNotStart = (what: string): string => `${what} did not start, and nothing took its time (a fixed start)`;
const isMissing = (feed: string): string =>
  `${feed} was planned, and neither it nor anything in its place is in the log`;

/** The hours of the week as a rule names them: these hours of the day, every day. */
const everyDayAt = (hours: readonly number[]): string =>
  Array.from({ length: 168 }, (_, at) => (hours.includes(at % 24) ? "1" : "0")).join("");

/** A proof of play as its table says it: a row's level, name, code and counts. */
const proofSaid = (report: Proof) =>
  proofRows(report, "en").map((row) => [
    row.level,
    row.name,
    row.code,
    [row.counts.planned, row.counts.aired, row.counts.missed, row.counts.unplanned, row.counts.pending].join(" "),
  ]);

/** The labels of a pick's record, in the order the panel shows them. */
const whyLabels = (words: WhyWords): string[] => words.facts.map((fact) => fact.label);
/** What a pick's record says under one label. */
const whyFact = (words: WhyWords, label: string): string | undefined =>
  words.facts.find((fact) => fact.label === label)?.text;
/** The first pick of the one hour a change answers with: its first song. */
const firstPickOf = (view: Schedule) => view.hours[0]?.entries.find(isPicked);

describe("the web app and the API", () => {
  let app: TestApp;
  let scene: Scene;
  /** What Radio Dune plays, once a test has given it a library and a schedule. */
  let programme: Programme | null = null;
  /** The viewer's password: a test below has them choose another, which ends what they had open. */
  let viewerPassword = TEST_PASSWORD;

  beforeAll(async () => {
    app = await createTestApp();
    scene = await makeScene(app);
  });
  afterAll(async () => {
    await app.dispose();
  });

  test("nobody signed in: asking who I am is refused as signed out", async () => {
    const error = await failure(readMe(browser(app).api));
    expect(error.status).toBe(401);
    expect(error.code).toBe("unauthenticated");
    expect(isSignedOut(error)).toBe(true);
  });

  test("signing in, reading who I am, and signing out", async () => {
    const tab = browser(app);
    await signIn(tab.api, { email: scene.owner.email, password: TEST_PASSWORD });
    expect(tab.cookies()).not.toBeNull();

    const me = await readMe(tab.api);
    expect(me.user).toEqual({ id: scene.owner.userId, email: scene.owner.email, name: "owner" });
    expect(me.orgs).toEqual([{ id: scene.orgId, name: "Radio horizon", slug: "horizon", role: "owner" }]);

    await signOut(tab.api);
    expect(isSignedOut(await failure(readMe(tab.api)))).toBe(true);
  });

  test("a wrong password and an unknown address are refused alike, with a code the sign-in screen knows", async () => {
    const tab = browser(app);
    const wrong = await failure(signIn(tab.api, { email: scene.owner.email, password: "not the password" }));
    const nobody = await failure(signIn(tab.api, { email: "nobody@horizon.test", password: TEST_PASSWORD }));
    for (const error of [wrong, nobody]) {
      expect(error.status).toBe(401);
      expect(error.code).toBe("INVALID_EMAIL_OR_PASSWORD");
    }
    expect(tab.cookies()).toBeNull();
  });

  test("an organisation: its stations and what I may do there, as an owner and as a viewer", async () => {
    const asOwner = await readOrg(browser(app, scene.owner).api, scene.orgId);
    expect(asOwner.org).toEqual({ id: scene.orgId, name: "Radio horizon", slug: "horizon" });
    expect(asOwner.role).toBe("owner");
    expect(asOwner.permissions).toContain("org.manage");
    expect(asOwner.stations.map((station) => station.slug)).toEqual(["dune", "polder"]);
    expect(asOwner.stations[0]).toMatchObject({
      id: scene.stations[0]?.id,
      name: "Radio Dune",
      timezone: "Europe/Brussels",
      archived: false,
    });
    expect(asOwner.stations[0]?.permissions).toContain("alerts.acknowledge");

    const asViewer = await readOrg(browser(app, scene.viewer).api, scene.orgId);
    expect(asViewer.role).toBe("member");
    expect(asViewer.permissions).not.toContain("org.manage");
    expect(asViewer.stations.map((station) => station.slug)).toEqual(["dune"]);
    expect(asViewer.stations[0]?.permissions).toEqual(["station.view"]);
  });

  test("somebody else's organisation does not exist", async () => {
    const other = await app.newOrg("elsewhere");
    const error = await failure(readOrg(browser(app, other.owner).api, scene.orgId));
    expect(error.status).toBe(404);
    expect(error.code).toBe("not_found");
  });

  test("a station's light: unknown before anyone looked, ok after a look, an error when its box falls silent", async () => {
    const tab = browser(app, scene.viewer);
    const [dune, polder] = scene.stations;
    if (!dune || !polder) throw new Error("the scene has two stations");

    const before = await readMonitoring(tab.api, scene.orgId, dune.id);
    expect(before.level).toBe("unknown");
    expect(before.watch).toEqual({ at: null, late: true });
    expect(before.alerts).toEqual([]);

    await look(app);
    const fine = await readMonitoring(tab.api, scene.orgId, dune.id);
    expect(fine.level).toBe("ok");
    expect(fine.watch).toEqual({ at: app.now().toISOString(), late: false });
    expect(fine.now).toBe(app.now().toISOString());

    await boxFallsSilent(app);
    const silent = await readMonitoring(tab.api, scene.orgId, dune.id);
    expect(silent.level).toBe("error");
    expect(silent.alerts).toHaveLength(1);
    expect(silent.alerts[0]).toMatchObject({
      code: "box_silent",
      severity: "error",
      state: "open",
      subject: { kind: "box", id: scene.boxId, name: "Studio rack" },
      openedAt: app.now().toISOString(),
      resolvedAt: null,
      acknowledgedAt: null,
    });
    expect(silent.alerts[0]?.title).toContain("Studio rack");
    expect(silent.alerts[0]?.text).not.toBe("");

    // The viewer has no role at the other station: to them it does not exist.
    expect((await failure(readMonitoring(tab.api, scene.orgId, polder.id))).status).toBe(404);
    const asOwner = await readMonitoring(browser(app, scene.owner).api, scene.orgId, polder.id);
    expect(asOwner.level).toBe("ok");
  });

  test("an alert: seen by who may say so, then over and in the history, with who was told", async () => {
    const [dune] = scene.stations;
    if (!dune) throw new Error("the scene has a station");
    const viewer = browser(app, scene.viewer).api;
    const owner = browser(app, scene.owner).api;
    const [open] = (await readMonitoring(viewer, scene.orgId, dune.id)).alerts;
    if (!open) throw new Error("the box of the scene is silent");
    expect(open.acknowledgedBy).toBeNull();
    expect(open.resolution).toBeNull();

    // A viewer may look, not say they are on it.
    expect((await failure(acknowledgeAlert(viewer, scene.orgId, dune.id, open.id))).status).toBe(403);
    const seenAt = app.now().toISOString();
    const byOwner = { userId: scene.owner.userId, name: "owner" };
    const seen = await acknowledgeAlert(owner, scene.orgId, dune.id, open.id);
    expect(seen).toMatchObject({ id: open.id, state: "open", acknowledgedAt: seenAt, acknowledgedBy: byOwner });
    expect(await readAlertHistory(viewer, scene.orgId, dune.id)).toEqual({ alerts: [], more: false });

    // Who was told: the owner, by a mail that has gone out.
    const waiting = await readAlert(viewer, scene.orgId, dune.id, open.id);
    expect(waiting.notices).toHaveLength(1);
    expect(waiting.notices[0]).toMatchObject({ event: "opened", ...byOwner, sentAt: null, failedAt: null });
    await mailGoesOut(app);
    const told = await readAlert(viewer, scene.orgId, dune.id, open.id);
    expect(told.notices[0]).toMatchObject({ event: "opened", sentAt: app.now().toISOString() });
    expect(told).toMatchObject({ id: open.id, acknowledgedBy: byOwner });

    await boxComesBack(app, scene);
    expect(await readMonitoring(viewer, scene.orgId, dune.id)).toMatchObject({ level: "ok", alerts: [] });
    const history = await readAlertHistory(viewer, scene.orgId, dune.id);
    expect(history.more).toBe(false);
    expect(history.alerts).toHaveLength(1);
    expect(history.alerts[0]).toMatchObject({
      id: open.id,
      state: "resolved",
      resolution: "recovered",
      resolvedAt: app.now().toISOString(),
      acknowledgedBy: byOwner,
    });
    const over = await readAlert(viewer, scene.orgId, dune.id, open.id);
    expect(over.notices.map((notice) => notice.event)).toEqual(["opened", "resolved"]);

    // No such alert, an alert of another station, and something that is no id at all.
    const [, polder] = scene.stations;
    if (!polder) throw new Error("the scene has two stations");
    expect((await failure(readAlert(owner, scene.orgId, polder.id, open.id))).status).toBe(404);
    expect((await failure(readAlert(viewer, scene.orgId, dune.id, "alr_00000000000000000000000000"))).status).toBe(404);
    expect((await failure(readAlert(viewer, scene.orgId, dune.id, "../../me"))).status).toBe(404);
  });

  test("what a station runs on: its boxes, streams and studio devices, before and after they are heard of", async () => {
    const [dune, polder] = scene.stations;
    if (!dune || !polder) throw new Error("the scene has two stations");
    const viewer = browser(app, scene.viewer).api;
    const owner = browser(app, scene.owner).api;

    // A station that has nothing yet.
    expect(await readBoxes(owner, scene.orgId, polder.id)).toEqual([]);
    expect(await readStreams(owner, scene.orgId, polder.id)).toEqual([]);
    expect(await readDevices(owner, scene.orgId, polder.id)).toEqual([]);
    expect((await failure(readBoxes(viewer, scene.orgId, polder.id))).status).toBe(404);

    // A box that signed in and has told nothing about itself; a stream and a device nobody has heard of.
    const studio = await addStudio(app, scene);
    const quiet = await readBoxes(viewer, scene.orgId, dune.id);
    expect(quiet).toHaveLength(1);
    expect(quiet[0]).toMatchObject({
      id: scene.boxId,
      name: "Studio rack",
      role: "on_air",
      state: "enrolled",
      agentVersion: "2027.1.0",
      health: null,
      clock: null,
    });
    expect(await readStreams(viewer, scene.orgId, dune.id)).toEqual([
      {
        id: studio.streamId,
        name: "Radio Dune 128",
        url: "https://stream.radiodune.test/live.mp3",
        state: "unknown",
        checkedAt: null,
        trouble: null,
        badSince: null,
        levelDbfs: null,
        format: null,
        hearsSilence: null,
      },
    ]);
    const [unread] = await readDevices(viewer, scene.orgId, dune.id);
    expect(unread).toMatchObject({
      id: studio.deviceId,
      name: "UPS in the rack",
      model: "UPS (standard UPS-MIB)",
      host: "192.168.1.104",
      state: "unknown",
      toldAt: null,
    });
    expect(unread?.readings.map((reading) => reading.metric)).toEqual([
      "output_source",
      "battery_status",
      "on_battery_s",
      "battery_remaining_min",
      "battery_charge_pct",
      "battery_temperature_c",
      "output_load_pct",
      "alarms",
    ]);
    for (const reading of unread?.readings ?? []) {
      expect(reading).toMatchObject({ text: null, level: "unknown", at: null });
    }

    // The box reports, and Tinbox listens to the stream.
    await boxTells(app, scene, studio);
    await streamIsHeard(app, scene, studio);
    await look(app);
    const now = app.now().toISOString();
    const [box] = await readBoxes(viewer, scene.orgId, dune.id);
    expect(box).toMatchObject({ lastSeenAt: now, clock: { offsetMs: 300, checkedAt: now } });
    expect(box?.health).toMatchObject({ at: now, temperatureC: 47.5, load1m: 0.42, usbSoundCards: 1 });
    expect(freeWords(box?.health?.diskFreeBytes ?? null, box?.health?.diskTotalBytes ?? null)).toBe(
      "182 GB free of 256 GB",
    );
    expect(freeWords(box?.health?.memoryAvailableBytes ?? null, box?.health?.memoryTotalBytes ?? null)).toBe(
      "5.2 GB free of 8.0 GB",
    );
    // Since when it runs is told to the minute.
    expect(box?.health?.upSince).toMatch(/:00\.000Z$/);
    expect(clockWords(box?.clock?.offsetMs ?? 0)).toBe("0.3 s ahead");

    const [stream] = await readStreams(viewer, scene.orgId, dune.id);
    expect(stream).toMatchObject({ state: "ok", checkedAt: now, trouble: null, badSince: null, hearsSilence: true });
    expect(loudnessWords(stream?.levelDbfs ?? 0)).toBe("−12.2 dBFS");
    expect(formatWords(stream?.format ?? null)).toBe("MP3, 98 kbps, 44.1 kHz, stereo");

    const [ups] = await readDevices(viewer, scene.orgId, dune.id);
    expect(ups).toMatchObject({ state: "answers", toldAt: now });
    expect(ups?.readings.map((reading) => [reading.label, reading.text, reading.level])).toEqual([
      ["power source", "mains", "ok"],
      ["battery", "normal", "ok"],
      ["time on battery", "0 s", "ok"],
      ["time the battery still lasts", "48 min", "ok"],
      ["battery charge", "100 %", "ok"],
      ["battery temperature", "27 °C", "ok"],
      ["load on the output", "34 %", "ok"],
      ["number of alarms the UPS shows", "0", "ok"],
    ]);
    expect((await readMonitoring(viewer, scene.orgId, dune.id)).alerts).toEqual([]);

    // The power goes: the UPS says so, and the alerts are about the UPS.
    await boxTells(app, scene, studio, "battery");
    await look(app);
    const dark = await readMonitoring(viewer, scene.orgId, dune.id);
    expect(dark.level).toBe("warning");
    expect(alertsAbout(dark.alerts, "device", studio.deviceId).map((alert) => [alert.code, alert.title])).toEqual([
      ["device_reading", 'UPS "UPS in the rack": power source is battery'],
      ["device_reading", 'UPS "UPS in the rack": number of alarms the UPS shows is 1'],
    ]);
    expect(alertsAbout(dark.alerts, "box", scene.boxId)).toEqual([]);
    const [onBattery] = await readDevices(viewer, scene.orgId, dune.id);
    expect(onBattery?.readings.map((reading) => [reading.metric, reading.text, reading.level]).slice(0, 2)).toEqual([
      ["output_source", "battery", "warning"],
      ["battery_status", "normal", "ok"],
    ]);

    // The power is back and stays so for longer than a reading must stay right: the alerts are over.
    await studioRunsFor(app, scene, studio, 7 * 60_000);
    expect(await readMonitoring(viewer, scene.orgId, dune.id)).toMatchObject({ level: "ok", alerts: [] });
  });

  test("an invitation: what it is for, accepting it makes an account and signs it in", async () => {
    const invited = await app.call("POST", `/api/orgs/${scene.orgId}/invitations`, {
      cookie: scene.owner.cookie,
      body: { email: "new@horizon.test", role: "member", stationRoles: [] },
    });
    expect(invited.status).toBe(201);
    const token = app.invitationToken("new@horizon.test");

    const tab = browser(app);
    expect(await readInvitation(tab.api, token)).toEqual({
      orgName: "Radio horizon",
      email: "new@horizon.test",
      accountExists: false,
    });

    const short = await failure(
      acceptInvitation(tab.api, token, { name: "Noor", password: "x".repeat(PASSWORD_MIN - 1) }),
    );
    expect(short.status).toBe(400);
    expect(short.issues.map((issue) => issue.path)).toEqual(["password"]);

    expect(await acceptInvitation(tab.api, token, { name: "Noor", password: "x".repeat(PASSWORD_MIN) })).toEqual({
      orgId: scene.orgId,
    });
    const me = await readMe(tab.api);
    expect(me.user.name).toBe("Noor");
    expect(me.orgs.map((org) => org.slug)).toEqual(["horizon"]);

    // Used once: after that the link is like any link that never was.
    expect((await failure(readInvitation(tab.api, token))).status).toBe(404);
    expect((await failure(readInvitation(tab.api, "no-such-invitation"))).status).toBe(404);
  });

  test("an invitation to someone with an account is accepted by signing in to it", async () => {
    const other = await app.newOrg("second");
    const invited = await app.call("POST", `/api/orgs/${other.orgId}/invitations`, {
      cookie: other.owner.cookie,
      body: { email: scene.viewer.email, role: "member", stationRoles: [] },
    });
    expect(invited.status).toBe(201);
    const token = app.invitationToken(scene.viewer.email);

    const stranger = browser(app);
    expect((await readInvitation(stranger.api, token)).accountExists).toBe(true);
    expect(isSignedOut(await failure(acceptInvitation(stranger.api, token)))).toBe(true);

    const tab = browser(app, scene.viewer);
    expect(await acceptInvitation(tab.api, token)).toEqual({ orgId: other.orgId });
    expect((await readMe(tab.api)).orgs.map((org) => org.slug)).toEqual(["horizon", "second"]);
  });

  test("a forgotten password: the mail's link leads to the screen that chooses a new one", async () => {
    const tab = browser(app);
    const mailsBefore = app.mails.length;
    await askForPasswordReset(tab.api, "nobody@horizon.test");
    expect(app.mails).toHaveLength(mailsBefore);

    await askForPasswordReset(tab.api, scene.viewer.email);
    const mail = app.mails.at(-1);
    expect(mail?.to).toBe(scene.viewer.email);
    const link = /https?:\/\/\S+/.exec(mail?.text ?? "")?.[0];
    if (link === undefined) throw new Error("the mail has no link");

    // The link is the API's; it sends the browser on to this app's own screen with the token.
    const url = new URL(link);
    const followed = await app.app.request(`${url.pathname}${url.search}`);
    expect(followed.status).toBe(302);
    const landing = new URL(followed.headers.get("location") ?? "", url);
    expect(landing.pathname).toBe(RESET_PATH);
    const token = landing.searchParams.get("token");
    if (token === null) throw new Error("the link carries no token");

    const short = await failure(choosePassword(tab.api, { token, password: "x".repeat(PASSWORD_MIN - 1) }));
    expect(short.status).toBe(400);
    expect(short.code).toBe("PASSWORD_TOO_SHORT");

    const chosen = "a new and longer password";
    await choosePassword(tab.api, { token, password: chosen });
    expect((await failure(choosePassword(tab.api, { token, password: chosen }))).code).toBe("INVALID_TOKEN");
    expect(isSignedOut(await failure(signIn(tab.api, { email: scene.viewer.email, password: TEST_PASSWORD })))).toBe(
      true,
    );
    await signIn(tab.api, { email: scene.viewer.email, password: chosen });
    expect((await readMe(tab.api)).user.email).toBe(scene.viewer.email);
    viewerPassword = chosen;
  });

  test("the library before anything is brought in: no items, no categories, nothing to count", async () => {
    const owner = browser(app, scene.owner).api;
    expect(await readItems(owner, scene.orgId, itemsAsked(askedOf({})))).toEqual({ items: [], total: 0 });
    expect(await readCategories(owner, scene.orgId)).toEqual([]);
    expect(await readAudioCheck(owner, scene.orgId)).toMatchObject({
      items: 0,
      withoutAudio: 0,
      notAnalysed: 0,
      sharingAudio: 0,
      withFault: 0,
    });
  });

  test("a station's schedule: nothing before it is generated, then a day's hours and the hour arranged by hand", async () => {
    const [dune, polder] = scene.stations;
    if (!dune || !polder) throw new Error("the scene has two stations");
    const owner = browser(app, scene.owner).api;
    const viewer = browser(app).api;
    await signIn(viewer, { email: scene.viewer.email, password: viewerPassword });
    const second = 1000;
    const minute = 60 * second;

    const before = await readScheduleDay(owner, scene.orgId, dune.id, todayAt(app.now(), dune.timezone));
    expect(before).toEqual({
      hours: [],
      items: {},
      clocks: {},
      feeds: {},
      breakTypes: {},
      categories: {},
      problems: {},
    });

    programme = await addProgramme(app, scene);
    const { hourStartsAt } = programme;
    // The hour that starts next may be tomorrow's first.
    const day = todayAt(new Date(hourStartsAt), dune.timezone);
    const view = await readScheduleDay(viewer, scene.orgId, dune.id, day);
    const hour = view.hours.find((one) => Date.parse(one.startsAt) === hourStartsAt);
    if (hour === undefined) throw new Error("the hour that starts next has no schedule");
    expect(keyedHours(view.hours).find((one) => one.hour.id === hour.id)?.key).toBe(String(hour.hour));
    expect(hourClockWords(hour, view)).toBe("Daytime");
    expect(hourSpanWords(hour, dune.timezone)).toMatch(/^\d\d:00–\d\d:00$/);

    // The hour as a programmer arranged it: every song where it was put, the ident on the half hour.
    const rows = planRows(hour, view);
    const into = (row: (typeof rows)[number]): number | null =>
      row.startsAt === null ? null : row.startsAt - hourStartsAt;
    expect(rows).toHaveLength(21);
    expect(rows.slice(0, 5).map((row) => [row.title, row.artists, row.category, into(row), row.lengthMs])).toEqual([
      ["Time signal", null, "Jingle", 0, 5 * second],
      ["News", null, "News", 5 * second, 3 * minute + 5 * second],
      ["After the news", null, "Ads", 3 * minute + 10 * second, 48 * second],
      ["Low Tide", "The Breakwaters", "Hits", 3 * minute + 58 * second, 3 * minute + 58 * second],
      ["Dance Hall Sunday", "Rosa and the Regulars", "Gold", 7 * minute + 56 * second, 4 * minute + 21 * second],
    ]);
    const words = (row: (typeof rows)[number]): string[] => row.checks.map((check) => check.word);
    expect(rows.slice(0, 3).map(words)).toEqual([["Fixed start"], ["From clock"], ["From clock"]]);
    // Every song says a person put it there, whatever the generator had picked for its place;
    // the one that waits in reserve says that first.
    const songs = rows.filter((row) => row.content === "song");
    expect(songs).toHaveLength(17);
    // The one song without audio says so before anything else.
    const standing = (row: (typeof rows)[number]): string => words(row).find((word) => word !== "No audio") ?? "";
    expect(songs.map(standing).filter((word) => word !== "Placed by hand")).toEqual(["Reserve"]);
    expect(songs.every((row) => words(row).includes("Locked"))).toBe(true);
    expect(songs.filter((row) => words(row)[0] === "No audio").map((row) => row.title)).toEqual(["Paper Boats"]);
    expect(rows.flatMap((row) => row.checks).find((check) => check.word === "No audio")?.tone).toBe("warning");
    // The ident keeps its time: the song before it is cut, and the one after that waits in
    // reserve, held there by who put it in the hour.
    expect(rows.slice(9, 12).map((row) => [row.title, into(row), words(row)])).toEqual([
      ["Glass Kites", 28 * minute + 8 * second, ["Placed by hand", "Locked", "Cut by 1:39"]],
      ["Ferris Wheel Summer", null, ["Reserve", "Locked"]],
      ["Station ident", 30 * minute, ["Fixed start"]],
    ]);
    const stats = hourStats(hour, view);
    expect(stats).toMatchObject({
      filledMs: 60 * minute,
      openMs: 0,
      overMs: 0,
      music: { ms: 55 * minute + 57 * second, count: 16 },
      breaks: { ms: 48 * second, count: 1 },
      bulletins: { ms: 3 * minute + 5 * second, count: 1 },
      reserve: 1,
    });
    expect(stats.picks.met).toBe(stats.picks.count);
    // A song without audio will not play, and the last song starts half a minute before the hour ends.
    const notes = hourNotes(hour, view, dune.timezone);
    expect(notes).toHaveLength(2);
    expect(notes[0]).toMatch(
      /^“Paper Boats” at \d\d:24:48 will not play: no audio is stored for it\. The box goes on with what follows\.$/,
    );
    expect(notes[1]).toMatch(/^“Tin Roof Rain” at \d\d:59:30 plays only 0:30 of its 3:40: the next hour cuts it\.$/);

    // An hour the generator filled: every pick comes from a category and says how the rules stand.
    // It is the hour after the one arranged by hand, which may be the first of the day after.
    const afterAt = hourStartsAt + 60 * minute;
    const after = await readScheduleDay(viewer, scene.orgId, dune.id, todayAt(new Date(afterAt), dune.timezone));
    const generated = after.hours.find((one) => Date.parse(one.startsAt) === afterAt);
    if (generated === undefined) throw new Error("the hour after the next one has no schedule");
    const picks = planRows(generated, after).filter((row) => words(row).includes("Rules met"));
    expect(picks.length).toBeGreaterThan(10);
    expect(picks.every((row) => row.category === "Hits" || row.category === "Gold")).toBe(true);
    expect(hourStats(generated, after).picks.met).toBe(hourStats(generated, after).picks.count);

    // Generating is for who may programme the station; a day that has a schedule keeps it.
    // A Thursday: the story starts on a Monday, and a weekday is the Daytime clock all day.
    const far = dayFrom(day, 3);
    const refused = await failure(generateDay(viewer, scene.orgId, dune.id, far));
    expect(refused.status).toBe(403);
    expect(await generateDay(owner, scene.orgId, dune.id, far)).toEqual({
      generated: 24,
      kept: 0,
      entries: 24 * 21,
      hoursWithWarnings: 0,
    });
    expect(await generateDay(owner, scene.orgId, dune.id, far)).toMatchObject({ generated: 0, kept: 24 });
    const later = await readScheduleDay(owner, scene.orgId, dune.id, far);
    expect(later.hours).toHaveLength(24);

    // One hour again: the same hour comes back, laid out once more.
    const [first] = later.hours;
    if (first === undefined) throw new Error("the day has no hours");
    expect((await failure(regenerateHour(viewer, scene.orgId, dune.id, first.id))).status).toBe(403);
    const again = await regenerateHour(owner, scene.orgId, dune.id, first.id);
    expect(again.hours).toHaveLength(1);
    expect(again.hours[0]).toMatchObject({ id: first.id, revision: first.revision + 1 });
    // The hour on air has a schedule too, and it stays as it is.
    const today = await readScheduleDay(owner, scene.orgId, dune.id, todayAt(app.now(), dune.timezone));
    const running = today.hours.find((one) => Date.parse(one.startsAt) <= app.now().getTime());
    if (running === undefined) throw new Error("the hour on air has no schedule");
    const started = await failure(regenerateHour(owner, scene.orgId, dune.id, running.id));
    expect(started).toMatchObject({ status: 409, code: "hour_started" });
    expect(started.message).toBe("This hour is on air or over, so its schedule stays as it is.");
  });

  test("an entry of an hour to come: another item in its place, locked and let go, by who programmes the station", async () => {
    const [dune] = scene.stations;
    if (!dune || programme === null) throw new Error("the scene has a station with a programme");
    const owner = browser(app, scene.owner).api;
    const viewer = browser(app).api;
    await signIn(viewer, { email: scene.viewer.email, password: viewerPassword });
    const zone = dune.timezone;
    // The Thursday the test before this one generated: none of its hours has started.
    const far = dayFrom(todayAt(new Date(programme.hourStartsAt), zone), 3);
    const view = await readScheduleDay(owner, scene.orgId, dune.id, far);
    const hour = view.hours[5];
    if (hour === undefined) throw new Error("the day has a sixth hour");
    // A song's place is a person's to change. The clock's own item comes back with every
    // generating, so it has no lock; a bulletin and a break are filled by their own pages.
    const [signal, news, adBreak] = hour.entries;
    const pickAt = hour.entries.findIndex((entry) => entry.origin === "category" && !entry.reserve);
    const pick = hour.entries[pickAt];
    const next = hour.entries[pickAt + 1];
    if (!signal || !news || !adBreak || !pick || !next) throw new Error("the hour has its clock's entries");
    expect([signal.kind, news.kind, adBreak.kind]).toEqual(["item", "bulletin", "break"]);
    const others = hour.entries.length - 1;
    const nothing = { replace: false, lock: null, move: false, out: false };
    // The signal starts on the hour, as the clock sets it: it keeps its place.
    expect(entryActsOf(signal, others)).toEqual({ replace: true, lock: null, move: false, out: false });
    expect(entryActsOf(news, others)).toEqual(nothing);
    expect(entryActsOf(adBreak, others)).toEqual(nothing);
    expect(entryActsOf(pick, others)).toEqual({ replace: true, lock: "lock", move: true, out: true });

    // Paper Boats has no audio stored, so the generator never picks it: no hour of the day has it.
    const [boats] = (await readItems(owner, scene.orgId, pickerAsked("paper boats"))).items;
    if (boats === undefined) throw new Error("the library has Paper Boats");
    expect(Object.keys(view.items)).not.toContain(boats.id);
    const chosen = swapItemOf(boats);
    expect(chosen).toEqual({
      id: boats.id,
      title: "Paper Boats",
      artists: ["Juno Hale"],
      kind: "song",
      lengthMs: 200_000,
      problem: "no_audio",
    });
    // A person may plan it all the same, and the form says what that means.
    expect(swapProblem(chosen, pick, "en")).toBeNull();
    expect(swapNotes(chosen, pick, hour, zone, "en")).toEqual([
      "It will not play as it is: no audio is stored for it. It keeps its place in the hour until it can.",
    ]);
    const body = swapOf(chosen, pick);
    if (body === null) throw new Error("the choice can be sent");
    expect(body).toEqual({ itemId: boats.id });

    // Only who programmes the station changes its hours.
    expect((await failure(changeEntry(viewer, scene.orgId, dune.id, pick.id, body))).status).toBe(403);
    expect((await failure(changeEntry(viewer, scene.orgId, dune.id, pick.id, { locked: true }))).status).toBe(403);

    // The answer is the hour as it is afterwards: the entry is the same entry, with the item a
    // person put there, locked, and what follows moved by what the lengths differ.
    const swapped = await changeEntry(owner, scene.orgId, dune.id, pick.id, body);
    expect(swapped.hours).toHaveLength(1);
    const [after] = swapped.hours;
    const held = after?.entries.find((entry) => entry.id === pick.id);
    const moved = after?.entries.find((entry) => entry.id === next.id);
    if (!after || !held || !moved) throw new Error("the hour kept its entries");
    expect([held.itemId, held.origin, held.locked, held.why, held.durationMs]).toEqual([
      boats.id,
      "manual",
      true,
      null,
      200_000,
    ]);
    expect(after.revision).toBe(hour.revision + 1);
    expect(next.start.kind).toBe("follow");
    expect((moved.offsetMs ?? 0) - (next.offsetMs ?? 0)).toBe(200_000 - pick.durationMs);
    expect(checksIn(held, swapped)).toEqual(["No audio", "Placed by hand", "Locked"]);
    expect(hourNotes(after, swapped, zone)).toContainEqual(
      expect.stringMatching(/^“Paper Boats” at \d\d:\d\d:\d\d will not play: no audio is stored for it\./),
    );
    expect(entryActsOf(held, others)).toMatchObject({ replace: true, lock: "unlock" });

    // The item that stands there is not sent again; what the API refuses, it says in words for people.
    expect(swapProblem(chosen, held, "en")).toBe("This is the item that stands here already.");
    expect(swapOf(chosen, held)).toBeNull();
    const unknown = await failure(
      changeEntry(owner, scene.orgId, dune.id, pick.id, { itemId: `${boats.id.slice(0, -4)}0000` }),
    );
    expect([unknown.status, issueWords(unknown, "itemId")]).toEqual([
      400,
      "This item is not in the library or has no known length.",
    ]);
    const notAnItem = await failure(changeEntry(owner, scene.orgId, dune.id, news.id, { locked: true }));
    expect([notAnItem.status, issueWords(notAnItem, "")]).toEqual([
      400,
      "Only an item's place can be changed or locked.",
    ]);

    // Let go: the entry stays what a person put there, and can be held again.
    const loose = await changeEntry(owner, scene.orgId, dune.id, pick.id, { locked: false });
    const freed = loose.hours[0]?.entries.find((entry) => entry.id === pick.id);
    if (!freed) throw new Error("the hour kept the entry");
    expect([freed.itemId, freed.origin, freed.locked]).toEqual([boats.id, "manual", false]);
    expect(checksIn(freed, loose)).toEqual(["No audio", "Placed by hand"]);
    expect(entryActsOf(freed, others)).toMatchObject({ replace: true, lock: "lock" });

    // Locked, it stays when the hour is generated again, as the same entry.
    await changeEntry(owner, scene.orgId, dune.id, pick.id, { locked: true });
    const kept = await regenerateHour(owner, scene.orgId, dune.id, hour.id);
    const stayed = kept.hours[0]?.entries.find((entry) => entry.itemId === boats.id);
    expect([stayed?.id, stayed?.origin, stayed?.locked]).toEqual([pick.id, "manual", true]);
    // Let go, the generator picks for its place again.
    await changeEntry(owner, scene.orgId, dune.id, pick.id, { locked: false });
    const fresh = await regenerateHour(owner, scene.orgId, dune.id, hour.id);
    expect(fresh.hours[0]?.entries.some((entry) => entry.itemId === boats.id)).toBe(false);
    expect(fresh.hours[0]?.entries.every((entry) => entry.origin !== "manual")).toBe(true);

    // The hour on air stays as it is.
    const today = await readScheduleDay(owner, scene.orgId, dune.id, todayAt(app.now(), zone));
    const running = today.hours.find((one) => Date.parse(one.startsAt) <= app.now().getTime());
    const onAir = running?.entries.find((entry) => entry.kind === "item");
    if (onAir === undefined) throw new Error("the hour on air has an item");
    const started = await failure(changeEntry(owner, scene.orgId, dune.id, onAir.id, { locked: true }));
    expect([started.status, started.code]).toEqual([409, "hour_started"]);
  });

  test("an hour to come: an item added after an entry, moved and taken out, by who programmes the station", async () => {
    const [dune] = scene.stations;
    if (!dune || programme === null) throw new Error("the scene has a station with a programme");
    const owner = browser(app, scene.owner).api;
    const viewer = browser(app).api;
    await signIn(viewer, { email: scene.viewer.email, password: viewerPassword });
    const zone = dune.timezone;
    // The Thursday again, another of its hours: none has started.
    const far = dayFrom(todayAt(new Date(programme.hourStartsAt), zone), 3);
    const view = await readScheduleDay(owner, scene.orgId, dune.id, far);
    const hour = view.hours[6];
    const other = view.hours[7]?.entries[0];
    if (hour === undefined || other === undefined) throw new Error("the day has a seventh and an eighth hour");
    const [signal, news, adBreak] = hour.entries;
    const [first, second] = hour.entries.filter((entry) => entry.origin === "category" && !entry.reserve);
    if (!signal || !news || !adBreak || !first || !second) throw new Error("the hour has its clock's entries");

    // A place is the entry an item comes after. The hour opens on the time signal, on the hour,
    // so nothing can stand before that.
    const rows = planRows(hour, view);
    const places = hourPlaces(hour, rows, zone, "en");
    expect(places.map((place) => place.value)).toEqual(hour.entries.map((entry) => entry.id));
    expect(places[0]?.label).toMatch(/^Time signal \(\d\d:00:00\)$/);
    // Nothing is booked in the break of this hour, so it has no time.
    expect(places[2]).toEqual({ value: adBreak.id, label: "After the news (empty)" });

    // Paper Boats again: three minutes and twenty seconds that no hour of the day has.
    const [boats] = (await readItems(owner, scene.orgId, pickerAsked("paper boats"))).items;
    if (boats === undefined) throw new Error("the library has Paper Boats");
    const typed = { item: swapItemOf(boats), place: first.id };
    expect(addProblems(typed, places, "en")).toEqual({});
    expect(addNotes(typed, hour, zone, "en")).toEqual([
      "It will not play as it is: no audio is stored for it. It keeps its place in the hour until it can.",
    ]);
    const body = addOf(typed, places);
    if (body === null) throw new Error("the form can be sent");
    expect(body).toEqual({ itemId: boats.id, after: first.id });
    // What the page says it comes to, by the scheduler's own laying out.
    const foreseen = addOutcome(hour, 200_000, first.id);
    if (foreseen === null) throw new Error("the place is in the hour");
    expect(foreseen.offsetMs).toBe((first.offsetMs ?? 0) + first.durationMs);
    expect(addSaid(typed, hour, zone, "en")[0]).toMatch(/^It would start at \d\d:0\d:\d\d\.$/);

    // Only who programmes the station changes its hours.
    expect((await failure(addEntry(viewer, scene.orgId, dune.id, hour.id, body))).status).toBe(403);
    expect((await failure(changeEntry(viewer, scene.orgId, dune.id, first.id, { after: second.id }))).status).toBe(403);
    expect((await failure(takeOutEntry(viewer, scene.orgId, dune.id, first.id))).status).toBe(403);

    // The answer is the hour as it is afterwards: one entry more, after the one that was chosen,
    // locked, with no place of the clock, and the hour laid out as the page said it would be.
    const withIt = await addEntry(owner, scene.orgId, dune.id, hour.id, body);
    const [added] = withIt.hours;
    if (added === undefined) throw new Error("the answer has the hour");
    expect(added.entries).toHaveLength(hour.entries.length + 1);
    expect(added.revision).toBe(hour.revision + 1);
    const at = added.entries.findIndex((entry) => entry.id === first.id);
    const extra = added.entries[at + 1];
    if (extra === undefined) throw new Error("the item stands after the entry that was chosen");
    expect([extra.itemId, extra.element, extra.origin, extra.locked, extra.start.kind, extra.offsetMs]).toEqual([
      boats.id,
      null,
      "manual",
      true,
      "follow",
      foreseen.offsetMs,
    ]);
    const reserveOf = (of: typeof hour): string[] =>
      of.entries.filter((entry) => entry.durationMs > 0 && entry.offsetMs === null).map((entry) => entry.id);
    const wasReserve = reserveOf(hour);
    expect(reserveOf(added).filter((id) => !wasReserve.includes(id))).toHaveLength(foreseen.toReserve);
    expect(checksIn(extra, withIt)).toEqual(["No audio", "Placed by hand", "Locked"]);
    expect(entryActsOf(extra, added.entries.length - 1)).toEqual({
      replace: true,
      lock: "unlock",
      move: true,
      out: true,
    });
    expect(standsAfter(added, extra.id)).toBe(first.id);

    // A move: among the other entries, and the place it has is no move.
    const among = hourPlaces(added, planRows(added, withIt), zone, "en", extra.id);
    expect(among.map((place) => place.value)).toEqual(
      added.entries.filter((entry) => entry.id !== extra.id).map((entry) => entry.id),
    );
    expect(among.find((place) => place.value === first.id)?.label).toEndWith(" · where it stands now");
    expect(entryMoveOf(first.id, extra, added, among)).toBeNull();
    // To right after the news: three minutes and ten seconds into the hour.
    const move = entryMoveOf(news.id, extra, added, among);
    expect(move).toEqual({ after: news.id });
    const landing = moveOutcome(added, extra, news.id);
    if (move === null || landing === null) throw new Error("the move can be sent");
    expect(landing).toEqual({ offsetMs: 190_000, airMs: 200_000, toReserve: 0, fromReserve: 0 });
    expect(moveSaid(news.id, extra, added, zone, "en")).toEqual([
      expect.stringMatching(/^It would start at \d\d:03:10\.$/),
    ]);
    const movedTo = await changeEntry(owner, scene.orgId, dune.id, extra.id, move);
    const [after] = movedTo.hours;
    const moved = after?.entries.find((entry) => entry.id === extra.id);
    if (!after || !moved) throw new Error("the hour kept the entry");
    expect(standsAfter(after, extra.id)).toBe(news.id);
    // Only its place changed: it is the same entry, still locked, where the page said it would start.
    expect([moved.itemId, moved.origin, moved.locked, moved.offsetMs]).toEqual([
      boats.id,
      "manual",
      true,
      landing.offsetMs,
    ]);
    expect(after.revision).toBe(added.revision + 1);
    // The songs after it now start as much later as it is long.
    const offsetIn = (id: string): number | null => after.entries.find((entry) => entry.id === id)?.offsetMs ?? null;
    expect([offsetIn(first.id), offsetIn(second.id)]).toEqual([
      (first.offsetMs ?? 0) + 200_000,
      (second.offsetMs ?? 0) + 200_000,
    ]);

    // What the API refuses, it says in words for people.
    const fixed = await failure(changeEntry(owner, scene.orgId, dune.id, signal.id, { after: first.id }));
    expect([fixed.status, fixed.code, errorWords(fixed)]).toEqual([
      409,
      "fixed_start",
      "This entry starts at a time the clock sets, so it stays where it is. Another item can be put in its place.",
    ]);
    const elsewhere = await failure(changeEntry(owner, scene.orgId, dune.id, extra.id, { after: other.id }));
    expect([elsewhere.status, issueWords(elsewhere, "after")]).toEqual([400, "That is no other entry of this hour."]);
    const notAnItem = await failure(takeOutEntry(owner, scene.orgId, dune.id, news.id));
    expect([notAnItem.status, notAnItem.code, errorWords(notAnItem)]).toEqual([
      409,
      "not_an_item",
      "Only an item can be taken out of an hour. A bulletin and a break are filled by their own pages.",
    ]);

    // Taken out: the hour without it, and what followed it where the page said.
    const asked = takeOutAsked("Paper Boats", moved, after, "en");
    expect(asked.question).toBe("Take Paper Boats out of this hour?");
    expect(asked.said).toStartWith("A person added it to the hour, so nothing brings it back.");
    const without = await takeOutEntry(owner, scene.orgId, dune.id, extra.id);
    const [left] = without.hours;
    if (left === undefined) throw new Error("the answer has the hour");
    expect(left.entries.map((entry) => entry.id)).toEqual(hour.entries.map((entry) => entry.id));
    expect(left.entries.map((entry) => entry.offsetMs)).toEqual(hour.entries.map((entry) => entry.offsetMs));
    expect(left.revision).toBe(after.revision + 1);

    // An entry of the clock taken out leaves its place empty, until the hour is generated again.
    const gone = outOutcome(left, first.id);
    const fewer = await takeOutEntry(owner, scene.orgId, dune.id, first.id);
    expect(fewer.hours[0]?.entries).toHaveLength(hour.entries.length - 1);
    expect(fewer.hours[0]?.entries.some((entry) => entry.id === first.id)).toBe(false);
    const [short] = fewer.hours;
    if (short === undefined) throw new Error("the answer has the hour");
    const stillWaiting = reserveOf(short);
    expect(reserveOf(left).filter((id) => !stillWaiting.includes(id))).toHaveLength(gone.fromReserve);
    const again = await regenerateHour(owner, scene.orgId, dune.id, hour.id);
    expect(again.hours[0]?.entries.map((entry) => entry.element)).toEqual(hour.entries.map((entry) => entry.element));
    expect(again.hours[0]?.entries.every((entry) => entry.origin !== "manual")).toBe(true);

    // The hour on air stays as it is.
    const today = await readScheduleDay(owner, scene.orgId, dune.id, todayAt(app.now(), zone));
    const running = today.hours.find((one) => Date.parse(one.startsAt) <= app.now().getTime());
    const onAir = running?.entries.find((entry) => entry.kind === "item" && entry.start.kind === "follow");
    if (running === undefined || onAir === undefined) throw new Error("the hour on air has an item that follows on");
    const started = await failure(
      addEntry(owner, scene.orgId, dune.id, running.id, { itemId: boats.id, after: onAir.id }),
    );
    expect([started.status, started.code]).toEqual([409, "hour_started"]);
    expect((await failure(takeOutEntry(owner, scene.orgId, dune.id, onAir.id))).code).toBe("hour_started");
  });

  test("why a song was picked: its turn in the rotation, who would have played otherwise, and the song a rule passed over", async () => {
    const [dune] = scene.stations;
    if (!dune || programme === null) throw new Error("the scene has a station with a programme");
    const owner = browser(app, scene.owner).api;
    const viewer = browser(app).api;
    await signIn(viewer, { email: scene.viewer.email, password: viewerPassword });
    const zone = dune.timezone;
    const at = [owner, scene.orgId, dune.id] as const;
    // The Thursday again, at noon: two hours nobody changed, and none has started.
    const far = dayFrom(todayAt(new Date(programme.hourStartsAt), zone), 3);
    const day = await readScheduleDay(...at, far);
    const [noon, after] = [day.hours[12], day.hours[13]];
    if (noon === undefined || after === undefined) throw new Error("the day has an hour at noon and one after it");

    // A title stays 65 minutes away from itself. The hour is generated with that rule, so every
    // pick of it goes by the rotation as it stands now.
    const rules = (await readProgramme(...at)).rules;
    expect(rules.titleSeparationMin).toBe(0);
    await saveRules(...at, { ...rules, titleSeparationMin: 65 });
    const fresh = await regenerateHour(...at, noon.id);
    const first = firstPickOf(fresh);
    if (first === undefined) throw new Error("the hour has a pick");
    // The first song of the hour had rested the longest of the station's songs that can play:
    // nothing stood in its way, and the record names who would have played otherwise.
    const words = whyWords(first, fresh, zone, "en");
    expect(whyTitle(first, fresh, "en")).toBe("Why this song");
    expect(words.said).toBe(itemSaid(fresh.items[first.itemId] ?? { title: "", artists: [] }));
    expect(whyLabels(words)).toEqual(["Picked from", "Its turn", "Before this", "Rules"]);
    expect(whyFact(words, "Picked from")).toBe("Hits and Gold: 23 items");
    expect(whyFact(words, "Its turn")).toBe("First in line: it had rested the longest.");
    expect(whyFact(words, "Before this")).toMatch(
      /^Its last turn was on (Mon|Tue|Wed|Thu) \d+ \w+ \d{4} at \d\d:\d\d\.$/,
    );
    expect(whyFact(words, "Rules")).toBe("It broke none.");
    expect(words.passedOver).toEqual([]);
    expect(words.nextInLine).toHaveLength(3);
    expect(words.nextInLine.every((other) => fresh.items[other.id] !== undefined && other.id !== first.itemId)).toBe(
      true,
    );
    // Every pick of the hour has its record, and every item a record names has its title.
    const picks = fresh.hours[0]?.entries.filter(isPicked) ?? [];
    expect(picks.length).toBeGreaterThan(10);
    const named = picks.flatMap((pick) => {
      const told = whyWords(pick, fresh, zone, "en");
      return [told.said, ...told.passedOver.map((other) => other.said), ...told.nextInLine.map((other) => other.said)];
    });
    expect(named).not.toContain("An item that is no longer in the library");
    // What a person put in an hour, the clock's own item, a bulletin and a break have no record.
    expect(fresh.hours[0]?.entries.filter((entry) => !isPicked(entry)).map((entry) => entry.why)).toEqual([
      null,
      null,
      null,
      null,
    ]);

    // The same song is put by hand at the start of the hour after: an hour later, so within the
    // 65 minutes. Generated again, the hour passes it over and says which rule stopped it.
    const opening = after.entries.find(isPicked);
    if (opening === undefined) throw new Error("the hour after has a pick");
    await changeEntry(...at, opening.id, { itemId: first.itemId });
    const again = await regenerateHour(...at, noon.id);
    const second = firstPickOf(again);
    if (second === undefined) throw new Error("the hour has a pick");
    expect(second.itemId).not.toBe(first.itemId);
    const told = whyWords(second, again, zone, "en");
    expect(told.passedOver).toEqual([{ id: first.itemId, said: words.said, stopped: "Too close to the same title" }]);
    expect(told.passedOverMore).toBeNull();
    expect(whyFact(told, "Its turn")).toBe("Number 2 in line: 1 item had rested longer.");
    expect(whyFact(told, "Rules")).toBe("It broke none.");
    // The plan's badge still says that the pick itself met the rules.
    const row = planRows(again.hours[0] ?? noon, again).find((line) => line.id === second.id);
    expect(row?.checks.map((check) => check.word)).toContain("Rules met");

    // Anyone who sees the station reads the same record.
    const seen = (await readScheduleDay(viewer, scene.orgId, dune.id, far)).hours[12]?.entries.find(isPicked);
    expect(seen?.why).toEqual(second.why);

    // The station gets back the rules it had: no rule stands in the way of what the story plans next.
    expect(await saveRules(...at, rules)).toEqual(rules);
  });

  test("the library: its items with the file behind each, by words, kind, category and what is wrong", async () => {
    programme ??= await addProgramme(app, scene);
    // Anyone with a role at a station reads the organisation's library.
    const viewer = browser(app).api;
    await signIn(viewer, { email: scene.viewer.email, password: viewerPassword });
    const ask = (search: Parameters<typeof askedOf>[0]) => readItems(viewer, scene.orgId, itemsAsked(askedOf(search)));
    const titles = async (search: Parameters<typeof askedOf>[0]): Promise<string[]> =>
      (await ask(search)).items.map((item) => item.title);

    // Twenty-four songs, four jingles and two spots, by title.
    const all = await ask({});
    expect(all.total).toBe(30);
    expect(all.items.map((item) => item.title).slice(0, 3)).toEqual([
      "Ads open",
      "Bakery spring",
      "Bike shop open day",
    ]);
    expect(await readAudioCheck(viewer, scene.orgId)).toEqual({
      items: 30,
      withoutAudio: 1,
      notAnalysed: 0,
      sharingAudio: 0,
      withFault: 2,
      faults: expect.objectContaining({ flipped_channel: 1, low_bitrate: 1, clipping: 1, unreadable: 0 }),
    });

    // The categories as a tree, each with the items that are in it itself.
    const categories = await readCategories(viewer, scene.orgId);
    expect(
      categoryTree(categories).map((row) => [row.depth, row.category.name, row.category.items, row.items]),
    ).toEqual([
      [0, "Music", 0, 24],
      [1, "Gold", 9, 9],
      [1, "Hits", 15, 15],
    ]);
    const music = categories.find((category) => category.name === "Music");
    const gold = categories.find((category) => category.name === "Gold");
    // A category is asked with everything below it.
    expect((await ask({ category: music?.id })).total).toBe(24);
    expect((await ask({ category: gold?.id })).total).toBe(9);

    expect(await titles({ kind: "jingle" })).toEqual(["Ads open", "News intro", "Station ident", "Time signal"]);
    expect(await titles({ q: "tidelines" })).toEqual(["Ferris Wheel Summer", "Harbour Wall", "Slow Carousel"]);
    // A spot is found by the number the station gave it.
    expect(await titles({ q: "cp1" })).toEqual(["Bakery spring"]);
    expect(await titles({ q: "tidelines", category: gold?.id, kind: "spot" })).toEqual([]);
    expect(await titles({ show: "archived" })).toEqual([]);
    expect(await titles({ show: "shared" })).toEqual([]);

    // What is wrong, in the words of the list.
    const faulty = await ask({ show: "fault" });
    expect(faulty.items.map((item) => [item.title, qualityOf(item).map((one) => one.word)])).toEqual([
      ["Deck Chairs", ["Low bit rate", "Clipping"]],
      ["Windbreak", ["One side flipped"]],
    ]);
    expect(faulty.items.map((item) => offAirWords(item))).toEqual([null, null]);
    const [silent] = (await ask({ show: "no-audio" })).items;
    expect(silent).toMatchObject({ title: "Paper Boats", audio: null, lengthMs: 200_000 });
    expect(silent && qualityOf(silent)).toEqual([{ tone: "warning", word: "No audio" }]);
    expect(silent && offAirWords(silent)).toBe("No audio is stored for it.");

    // One item, with its file and its cue points.
    const [found] = (await ask({ q: "harbour wall" })).items;
    if (found === undefined) throw new Error("Harbour Wall is in the library");
    const wall = await readItem(viewer, scene.orgId, found.id);
    expect(wall).toEqual(found);
    expect(wall).toMatchObject({
      kind: "song",
      title: "Harbour Wall",
      artists: [{ name: "The Tidelines" }],
      categoryIds: [gold?.id],
      year: 1980,
      archived: false,
    });
    expect(wall.lengthMs === null ? null : lengthWords(wall.lengthMs)).toBe("4:14");
    expect(qualityOf(wall)).toEqual([{ tone: "ok", word: "Clean" }]);
    expect(wall.audio?.format && codingWords(wall.audio.format)).toBe("MP3, 192 kbps, 44.1 kHz, stereo");
    expect(wall.audio?.loudnessLufs === null || wall.audio === null ? null : lufsWords(wall.audio.loudnessLufs)).toBe(
      "−11.0 LUFS",
    );
    expect(wall.cues && cueRows(wall.cues).map((row) => [row.label, row.atMs])).toEqual([
      ["Start", 300],
      ["Intro ends", 12_300],
      ["Next starts", 254_300],
      ["End", 257_300],
    ]);
    expect(wall.cues?.source).toBe("manual");

    // A jingle as a studio saves it.
    const [signal] = (await ask({ q: "time signal" })).items;
    expect(signal?.audio?.format && codingWords(signal.audio.format)).toBe("WAV, 1536 kbps, 48 kHz, stereo");

    const error = await failure(readItem(viewer, scene.orgId, "itm_00000000000000000000000000"));
    expect(error.status).toBe(404);
  });

  test("the library changed: an item is added, changed in what differs, given cue points and put away, by who may", async () => {
    programme ??= await addProgramme(app, scene);
    await addLibraryChoices(app, scene);
    const owner = browser(app, scene.owner).api;
    const viewer = browser(app).api;
    await signIn(viewer, { email: scene.viewer.email, password: viewerPassword });
    const at = [owner, scene.orgId] as const;
    // Who may change the library is told with the organisation.
    expect((await readOrg(...at)).permissions).toContain("library.edit");
    expect((await readOrg(viewer, scene.orgId)).permissions).not.toContain("library.edit");

    // What a form chooses from, for anyone who reads the library.
    const categories = await readCategories(...at);
    const gold = categories.find((category) => category.name === "Gold");
    const hits = categories.find((category) => category.name === "Hits");
    const [evenings] = await readDayParts(viewer, scene.orgId);
    const [mood] = await readAttributes(viewer, scene.orgId);
    if (!gold || !hits || !evenings || !mood)
      throw new Error("the library has categories, a day part and an attribute");
    expect(evenings.name).toBe("Evenings");
    expect([mood.name, mood.values.map((value) => value.name)]).toEqual(["Mood", ["Calm", "Bright"]]);
    const [calm, bright] = mood.values;
    if (!calm || !bright) throw new Error("the mood has two values");

    // A new item as the form sends it. Another spelling of an artist the library has is that artist.
    const form: TypedItem = {
      ...blankItem(),
      title: " Lantern Street ",
      artists: ["the tidelines", "Nora Quay", ""],
      year: "1987",
      album: "Night Ferry",
      categoryIds: [gold.id],
      dayPartId: evenings.id,
      attributes: { [mood.id]: calm.id },
    };
    expect(itemProblems(blankItem())).toEqual({ title: "Give it a title." });
    expect(itemProblems(form)).toEqual({});
    const made = await makeItem(...at, newItemOf(form));
    expect(made).toMatchObject({
      kind: "song",
      title: "Lantern Street",
      artists: [{ name: "The Tidelines" }, { name: "Nora Quay" }],
      categoryIds: [gold.id],
      attributes: { [mood.id]: calm.id },
      year: 1987,
      album: "Night Ferry",
      code: null,
      dayPartId: evenings.id,
      cues: null,
      lengthMs: null,
      audio: null,
      archived: false,
    });
    expect(offAirWords(made)).toBe("No audio is stored for it.");
    expect(saidOf(made, [mood])).toEqual([{ attribute: "Mood", value: "Calm" }]);
    // The form of an item as it stands changes nothing, so nothing is sent.
    expect(itemChange(made, typedItemOf(made))).toBeNull();

    // A change sends only what differs, and the rest stays.
    const change = itemChange(made, {
      ...typedItemOf(made),
      title: "Lantern Row",
      artists: ["The Tidelines"],
      categoryIds: [hits.id],
      attributes: { [mood.id]: bright.id },
      year: "",
      code: "LS-1",
    });
    expect(change).toEqual({
      title: "Lantern Row",
      artists: ["The Tidelines"],
      categoryIds: [hits.id],
      attributes: { [mood.id]: bright.id },
      year: null,
      code: "LS-1",
    });
    const changed = await changeItem(...at, made.id, change ?? {});
    expect(changed).toMatchObject({
      title: "Lantern Row",
      artists: [{ name: "The Tidelines" }],
      categoryIds: [hits.id],
      attributes: { [mood.id]: bright.id },
      year: null,
      code: "LS-1",
      album: "Night Ferry",
      dayPartId: evenings.id,
    });
    expect(await readItem(viewer, scene.orgId, made.id)).toEqual(changed);
    // An attribute that is taken off, and any hour again.
    const off = itemChange(changed, { ...typedItemOf(changed), attributes: { [mood.id]: "" }, dayPartId: "" });
    expect(off).toEqual({ attributes: { [mood.id]: null }, dayPartId: null });
    const plain = await changeItem(...at, made.id, off ?? {});
    expect([plain.attributes, plain.dayPartId, plain.title]).toEqual([{}, null, "Lantern Row"]);

    // Cue points as they are typed: places in the file. Whoever sets them is the one they are by.
    const cues = cuesChange(plain, { ...typedCuesOf(plain), inMs: "0:01", introMs: "0:12.5", outMs: "3:40" });
    expect(cues).toEqual({ inMs: 1000, introMs: 12_500, outroMs: null, segueMs: null, outMs: 220_000 });
    const cued = await changeItem(...at, made.id, { cues: cues ?? null });
    expect(cued.cues).toEqual({
      inMs: 1000,
      introMs: 12_500,
      outroMs: null,
      segueMs: null,
      outMs: 220_000,
      source: "manual",
    });
    expect(cued.lengthMs === null ? null : lengthWords(cued.lengthMs)).toBe("3:39");
    expect(cueProblems(cued, typedCuesOf(cued))).toEqual({});
    expect(cuesChange(cued, typedCuesOf(cued))).toBeUndefined();
    // What the form says before sending, the API refuses too: an end before the start.
    const backwards = { ...typedCuesOf(cued), inMs: "3:50" };
    expect(cueProblems(cued, backwards)).toEqual({ outMs: "The end comes after the start." });
    const refused = await failure(
      changeItem(...at, made.id, {
        cues: { inMs: 230_000, introMs: null, outroMs: null, segueMs: null, outMs: 220_000 },
      }),
    );
    expect(refused.status).toBe(400);
    // All of them taken away: the file would play from its first second to its last.
    const none = cuesChange(cued, { inMs: "", introMs: "", outroMs: "", segueMs: "", outMs: "" });
    expect(none).toBeNull();
    expect((await changeItem(...at, made.id, { cues: null })).cues).toBeNull();

    // A day part that is gone by the time the form is sent: the API says so, for its field.
    const gone = await failure(changeItem(...at, made.id, { dayPartId: "dpt_00000000000000000000000000" }));
    expect([gone.status, issueWords(gone, "dayPartId")]).toEqual([400, "Unknown day part."]);

    // Reading is for anyone at a station; changing is a programmer's and an admin's.
    expect((await failure(changeItem(viewer, scene.orgId, made.id, { title: "Mine" }))).status).toBe(403);
    expect((await failure(makeItem(viewer, scene.orgId, newItemOf(form)))).status).toBe(403);

    // Put away, it shows only when asked for, and is brought back as it was.
    const ask = async (search: Parameters<typeof askedOf>[0]): Promise<string[]> =>
      (await readItems(viewer, scene.orgId, itemsAsked(askedOf(search)))).items.map((item) => item.title);
    expect(await ask({ q: "lantern" })).toEqual(["Lantern Row"]);
    expect(awayWords(plain).yes).toBe("Put it away");
    const away = await changeItem(...at, made.id, { archived: true });
    expect(away.archived).toBe(true);
    expect(awayWords(away).yes).toBe("Bring it back");
    expect(await ask({ q: "lantern" })).toEqual([]);
    expect(await ask({ show: "archived" })).toEqual(["Lantern Row"]);
    expect((await changeItem(...at, made.id, { archived: false })).archived).toBe(false);
    expect((await readAudioCheck(...at)).items).toBe(31);
    // It stays put away: the tests that follow count the library that plays.
    await changeItem(...at, made.id, { archived: true });
    expect(await readAudioCheck(...at)).toMatchObject({ items: 30, withoutAudio: 1 });

    // Its audio is sent in from its page: the file as it is, which the API measures and stores.
    const send = (as: typeof owner, text: string, how: "keep" | "measure" = "keep") =>
      sendItemAudio(as, scene.orgId, made.id, new Blob([text]), "lantern row één.mp3", how);
    const bare = await readItem(...at, made.id);
    expect([sendWords(bare), asksForCues(bare), cuesWords(bare)]).toEqual([
      "Send a file in",
      false,
      "Tinbox measures where its audio starts and ends, and those become its cue points.",
    ]);
    expect((await failure(send(viewer, "audio: lantern row"))).status).toBe(403);
    // A page saved under the name of a song: the API says what it is, in words for the form.
    const page = await failure(send(owner, "<html><body>Sign in to download</body></html>"));
    expect([page.status, page.code, audioRefusedWords(page)]).toEqual([
      400,
      "not_audio",
      "The file holds no audio that Tinbox can play.",
    ]);
    expect((await readItem(...at, made.id)).audio).toBeNull();

    const given = await send(owner, "audio: lantern row");
    expect(given.changed).toBe(true);
    expect(given.item.audio).toMatchObject({ analysed: true, durationMs: 2000 });
    expect(given.item.cues?.source).toBe("analysis");
    expect(givenWords(given)).toBe("The file is stored, and the item plays it from now on: 0:01 on air.");
    expect(await readItem(viewer, scene.orgId, made.id)).toEqual(given.item);
    expect([sendWords(given.item), asksForCues(given.item), cuesWords(given.item)]).toEqual([
      "Replace the file",
      false,
      "Its cue points were measured, and are measured again from this file.",
    ]);
    // The very file once more changes nothing.
    const same = await send(owner, "audio: lantern row");
    expect([same.changed, givenWords(same)]).toEqual([
      false,
      "The item plays this very file already, so nothing changed.",
    ]);

    // Cue points set by ear are asked about when another file comes: they may not fit it.
    const byEar = await changeItem(...at, made.id, {
      cues: { inMs: 100, introMs: 400, outroMs: null, segueMs: null, outMs: 1500 },
    });
    expect([asksForCues(byEar), cuesWords(byEar), cuesPastFileWords(byEar)]).toEqual([true, null, null]);
    const kept = await send(owner, "audio: lantern row, another take", cuesAsked(byEar, "keep"));
    expect([kept.changed, kept.item.cues?.source, kept.item.cues?.introMs]).toEqual([true, "manual", 400]);
    const measured = await send(owner, "audio: lantern row, the single", cuesAsked(kept.item, "measure"));
    expect([measured.item.cues?.source, measured.item.cues?.introMs]).toEqual(["analysis", null]);
    // Put away as it is, it counts for nothing in the library that plays.
    expect(await readAudioCheck(...at)).toMatchObject({ items: 30, withoutAudio: 1 });
  });

  // The last to look at a station: the clock moves on to the next hour here.
  test("what a station sounds like: its clocks laid out in the hour, its week and its rules", async () => {
    const [dune, polder] = scene.stations;
    if (!dune || !polder) throw new Error("the scene has two stations");
    programme ??= await addProgramme(app, scene);
    // Anyone who sees the station reads it.
    const viewer = browser(app).api;
    await signIn(viewer, { email: scene.viewer.email, password: viewerPassword });
    const owner = browser(app, scene.owner).api;

    // A station that has nothing yet: empty lists, and the rules every station starts with.
    const nothing = await readProgramme(owner, scene.orgId, polder.id);
    expect(nothing).toMatchObject({ clocks: [], dayTemplates: [], specialDays: [], items: {}, pools: {} });
    expect(nothing.week).toEqual([null, null, null, null, null, null, null]);
    expect(chosenClock(nothing.clocks, undefined)).toBeNull();
    expect(ruleRows(nothing.rules).map((rule) => rule.value)).toEqual([
      "1 hour apart",
      "2 hours apart",
      "Kept",
      "Among the first 10 %",
    ]);

    const sound = await readProgramme(viewer, scene.orgId, dune.id);
    expect(sound.clocks.map((clock) => [clock.name, clock.archived, playsWords(clock.id, sound)])).toEqual([
      ["Daytime", false, "144 hours a week"],
      ["Night", false, "24 hours a week"],
      ["Old breakfast", true, "In no day"],
    ]);

    // The clock that opens: the first that is in use.
    const daytime = chosenClock(sound.clocks, undefined);
    if (daytime === null) throw new Error("no clock opens");
    expect(daytime.name).toBe("Daytime");
    const rows = clockRows(daytime, sound);
    expect(rows).toHaveLength(21);
    const line = (row: (typeof rows)[number]) => [
      row.offsetMs === null ? null : pastTheHour(row.offsetMs),
      row.title,
      rowLengthWords(row),
      row.checks.map((check) => check.word),
    ];
    expect(rows.slice(0, 4).map(line)).toEqual([
      ["00:00", "Time signal", "0:05", ["Fixed at 00:00"]],
      // The news with its opening tune, the break with its own.
      ["00:05", "News", "3:05", []],
      ["03:10", "After the news", "1:03", []],
      ["04:13", "Pick from Gold or Hits", "~3:49", []],
    ]);
    expect(rows[3]).toMatchObject({ content: "song", detail: "23 songs to pick from", usual: true });
    // Eight songs are listed before the ident on the half hour, and seven fit.
    expect(rows.slice(9, 13).map(line)).toEqual([
      ["27:07", "Pick from Gold or Hits", "~3:49", []],
      [null, "Pick from Gold or Hits", "~3:49", ["Reserve"]],
      ["30:00", "Station ident", "0:05", ["Fixed at 30:00"]],
      ["30:05", "Pick from Gold or Hits", "~3:49", []],
    ]);
    const stats = clockStats(rows, daytime);
    expect(stats).toMatchObject({ openMs: 0, airing: 19, reserve: 2 });
    expect(stats.music.count).toBe(15);
    expect(lengthWords(stats.breaks.ms)).toBe("1:03");
    expect(lengthWords(stats.bulletins.ms)).toBe("3:05");
    expect(fillsWords(stats)).toBe("the whole hour");
    expect(clockNotes(daytime, rows, sound)).toEqual([]);

    // The night's ident waits for the song on air at the half hour.
    const night = sound.clocks.find((clock) => clock.name === "Night");
    if (night === undefined) throw new Error("no night clock");
    const nightRows = clockRows(night, sound);
    expect(nightRows.slice(7, 11).map(line)).toEqual([
      ["27:04", "Pick from Gold", "~3:52", []],
      [null, "Pick from Gold", "~3:52", ["Reserve"]],
      ["30:56", "Station ident", "0:05", ["Soft at 30:00"]],
      ["31:01", "Pick from Gold or Hits", "~3:49", []],
    ]);
    expect(nightRows[0]?.detail).toBe("9 songs to pick from");

    // A clock that is put away, and too short for its hour.
    const old = chosenClock(sound.clocks, sound.clocks.find((clock) => clock.archived)?.id);
    if (old === null) throw new Error("no clock is put away");
    expect(clockNotes(old, clockRows(old, sound), sound)).toEqual([
      "The places end about 33:56 before the hour does, at 26:04.",
    ]);

    // The week: Monday to Friday one day, the weekend another, and Christmas like a weekend.
    const names = new Map(sound.clocks.map((clock) => [clock.id, clock.name]));
    expect(
      weekDays(sound).map((one) => [
        one.short,
        one.template?.name ?? null,
        one.runs.map((run) => `${names.get(run.clockId ?? "") ?? "none"} ${runWords(run)}`),
      ]),
    ).toEqual([
      ...["Mon", "Tue", "Wed", "Thu", "Fri"].map((short) => [short, "Weekday", ["Daytime 00 to 24"]]),
      ...["Sat", "Sun"].map((short) => [short, "Weekend", ["Night 00 to 07", "Daytime 07 to 19", "Night 19 to 24"]]),
    ]);
    expect(hoursWithoutClock(sound)).toBe(0);
    expect(
      sound.dayTemplates.map((template) => [
        template.name,
        templateUseWords(template.id, sound),
        templateWords(template, sound.clocks),
      ]),
    ).toEqual([
      ["Weekday", "Monday to Friday", "Daytime 00 to 24"],
      ["Weekend", "Saturday and Sunday, and 1 special day", "Night 00 to 07 · Daytime 07 to 19 · Night 19 to 24"],
    ]);
    // The story starts on a Monday; the special day is the Friday of the week after.
    const special = dayFrom(todayAt(app.now(), dune.timezone), 11);
    expect(specialDayRows(sound)).toEqual([{ day: special, words: dayWords(special), template: "Weekend" }]);
    expect(dayWords(special)).toStartWith("Fri ");

    // The scene's station switched every rule off.
    expect(ruleRows(sound.rules).map((rule) => [rule.value, rule.on])).toEqual([
      ["Off", false],
      ["Off", false],
      ["Not looked at", false],
      ["Longest rested first", true],
    ]);

    // Another organisation's station does not exist.
    const stranger = await failure(readProgramme(owner, scene.orgId, "stn_00000000000000000000000000"));
    expect(stranger.status).toBe(404);
  });

  test("a clock made, changed and put away by who programmes the station: the form's hour is sketched from what it holds", async () => {
    const [dune] = scene.stations;
    if (!dune) throw new Error("the scene has a station");
    programme ??= await addProgramme(app, scene);
    const viewer = browser(app).api;
    await signIn(viewer, { email: scene.viewer.email, password: viewerPassword });
    const owner = browser(app, scene.owner).api;
    const at = [owner, scene.orgId, dune.id] as const;

    const before = await readProgramme(...at);
    const categories = await readCategories(owner, scene.orgId);
    const hits = categories.find((category) => category.name === "Hits");
    const gold = categories.find((category) => category.name === "Gold");
    const [newsId] = Object.entries(before.feeds).find(([, feed]) => feed.name === "News") ?? [];
    const [breakId] = Object.entries(before.breakTypes).find(([, type]) => type.name === "After the news") ?? [];
    if (!hits || !gold || newsId === undefined || breakId === undefined) {
      throw new Error("the station has categories, a feed and a break type");
    }

    // A new clock in its form: the news on the hour, the break, a slot and an item. Nothing is chosen yet.
    let typed = { ...blankClock(), name: " Sunday morning " };
    for (const kind of ["bulletin", "break", "category", "item"] as const) typed = withPlace(typed, kind);
    expect(Object.keys(clockProblems(typed).byPlace)).toEqual(["p0", "p1", "p2", "p3"]);
    expect(sketchOf(typed, before).rows).toEqual([]);
    typed = withChange(typed, "p0", { feedId: newsId, starts: "fixed", at: "0" });
    typed = withChange(typed, "p1", { breakTypeId: breakId });
    typed = withChange(typed, "p2", { categoryIds: [hits.id] });

    // The item is found by searching the library, as the picker does.
    const found = await readItems(owner, scene.orgId, pickerAsked("ident"));
    expect(found.items.map((item) => [item.title, resultLine(item)])).toEqual([["Station ident", "Jingle"]]);
    const [ident] = found.items;
    if (ident === undefined) throw new Error("the library has an ident");
    typed = withChange(typed, "p3", { itemId: ident.id, starts: "fixed", at: "30:00" });
    expect(hasClockProblems(clockProblems(typed))).toBe(false);

    // The Hits alone are a pool no clock picks from yet: the API counts it for anyone who sees the station.
    expect(uncountedPools(typed, before.pools)).toEqual([hits.id]);
    const pool = await readPool(viewer, scene.orgId, dune.id, [hits.id]);
    const golden = before.pools[gold.id];
    const both = before.pools[[hits.id, gold.id].toSorted().join(" ")];
    if (golden === undefined || both === undefined) throw new Error("the clocks pick from Gold, and from both");
    expect(pool.kind).toBe("song");
    expect(pool.items + golden.items).toBe(both.items);
    // A set that a clock names is counted the same when it is asked for by itself.
    expect(await readPool(viewer, scene.orgId, dune.id, [gold.id, hits.id])).toEqual(both);
    // Nothing is counted for a category that does not exist; no category, or one twice, is not a question.
    expect(await readPool(viewer, scene.orgId, dune.id, ["cat_00000000000000000000000000"])).toEqual({
      items: 0,
      typicalMs: null,
      kind: null,
    });
    const none = await failure(readPool(viewer, scene.orgId, dune.id, []));
    expect([none.status, none.code]).toEqual([400, "invalid_request"]);
    const twice = await failure(readPool(viewer, scene.orgId, dune.id, [hits.id, hits.id]));
    expect([twice.status, twice.code]).toEqual([400, "invalid_request"]);

    // The hour as the form's clock would lie: until the pool is known its slot is not in it.
    expect(sketchOf(typed, before).rows.map((row) => row.place)).toEqual([1, 2, 4]);
    const names = namesWith(before, {
      categories,
      items: { [ident.id]: namedOf(ident) },
      pools: { [hits.id]: pool },
    });
    const sketch = sketchOf(typed, names);
    const line = (row: (typeof sketch.rows)[number]) => [
      row.offsetMs === null ? null : pastTheHour(row.offsetMs),
      row.title,
      rowLengthWords(row),
      row.checks.map((check) => check.word),
    ];
    expect(sketch.rows.map(line)).toEqual([
      ["00:00", "News", "3:05", ["Fixed at 00:00"]],
      ["03:05", "After the news", "1:03", []],
      ["04:08", "Pick from Hits", "~3:44", []],
      ["30:00", "Station ident", "0:05", ["Fixed at 30:00"]],
    ]);
    expect(sketch.byPlace.get("p2")?.detail).toBe(`${pool.items} songs to pick from`);
    expect(clockNotes(sketch.clock, sketch.rows, names)).toEqual([
      "About 22:08 is open before “Station ident” at 30:00: nothing is listed to play there.",
      "The places end about 29:55 before the hour does, at 30:05.",
    ]);

    // Made by who programmes the station, and by nobody else.
    const body = bodyOf(typed, false);
    const notTheirs = await failure(makeClock(viewer, scene.orgId, dune.id, body));
    expect(notTheirs.status).toBe(403);
    const made = await makeClock(...at, body);
    expect(made).toMatchObject({ name: "Sunday morning", archived: false, elements: body.elements });
    expect(isChanged(made, typedClockOf(made))).toBe(false);

    // A name that another clock of the station has is refused, in words for the name's field.
    const taken = await failure(makeClock(...at, { ...body, name: "Daytime" }));
    expect([taken.status, taken.code]).toEqual([409, "name_taken"]);
    expect(nameRefused(taken)).toBe("This name is in use already at this station.");
    expect(nameRefused(notTheirs)).toBeUndefined();

    // Changed: the slot picks from Gold as well, and the break goes after it. The clock is saved whole.
    typed = withMove(withChange(typedClockOf(made), "p2", { categoryIds: [gold.id, hits.id] }), "p1", 1);
    expect(isChanged(made, typed)).toBe(true);
    expect(uncountedPools(typed, before.pools)).toEqual([]);
    const saved = await saveClock(...at, made.id, bodyOf(typed, made.archived));
    expect(saved.elements.map((element) => element.kind)).toEqual(["bulletin", "category", "break", "item"]);
    expect(saved.updatedAt >= made.updatedAt).toBe(true);
    expect(isChanged(saved, typed)).toBe(false);

    // What the form says before sending, the API holds too: a fixed start lies after the one before it.
    const late = withChange(typedClockOf(saved), "p0", { at: "45:00" });
    expect(clockProblems(late).byPlace).toEqual({
      p3: { at: "This must be later than 45:00, the start that is set before it." },
    });
    const order = await failure(saveClock(...at, made.id, bodyOf(late, false)));
    expect(issueWords(order, "elements.3.start.offsetMs")).toBe(
      "Must be later than the fixed or soft start before it.",
    );
    // Something that is not there: only the API knows, and says so for the clock as a whole.
    const gone = await failure(
      saveClock(...at, made.id, {
        ...bodyOf(typed, false),
        elements: [{ kind: "bulletin", feedId: "fed_00000000000000000000000000", start: { kind: "follow" } }],
      }),
    );
    expect(issueWords(gone, "")).toBe("Names something that does not exist at this station.");
    const nobody = await failure(saveClock(...at, "clk_00000000000000000000000000", bodyOf(typed, false)));
    expect(nobody.status).toBe(404);

    // The programme has it, in no day; put away it is asked back.
    const after = await readProgramme(...at);
    const mine = after.clocks.find((clock) => clock.id === made.id);
    const daytime = after.clocks.find((clock) => clock.name === "Daytime");
    if (mine === undefined || daytime === undefined) throw new Error("the programme has both clocks");
    expect(mine.elements).toEqual(saved.elements);
    expect(playsWords(mine.id, after)).toBe("In no day");
    expect(clockAwayWords(mine, after)).toMatchObject({
      question: 'Put "Sunday morning" away?',
      said: "No day of the week plays it. Hours that were planned with it keep their plan.",
    });
    expect(clockAwayWords(daytime, after).said).toStartWith("The week still plays it in 144 hours:");
    const away = await saveClock(...at, mine.id, { name: mine.name, elements: mine.elements, archived: true });
    expect(away).toMatchObject({ archived: true, elements: mine.elements });
    expect(clockAwayWords(away, after).question).toBe('Bring "Sunday morning" back?');
    // Nothing else moved: the clocks in use are the two there were.
    const last = await readProgramme(...at);
    expect(last.clocks.filter((clock) => !clock.archived).map((clock) => clock.name)).toEqual(["Daytime", "Night"]);
  });

  test("a day made, changed and removed, the week said anew, and a special day added, changed and taken out, by who programmes the station", async () => {
    const [dune] = scene.stations;
    if (!dune) throw new Error("the scene has a station");
    programme ??= await addProgramme(app, scene);
    const viewer = browser(app).api;
    await signIn(viewer, { email: scene.viewer.email, password: viewerPassword });
    const owner = browser(app, scene.owner).api;
    const at = [owner, scene.orgId, dune.id] as const;
    const theirs = [viewer, scene.orgId, dune.id] as const;
    const today = todayAt(app.now(), dune.timezone);

    const before = await readProgramme(...at);
    const night = before.clocks.find((clock) => clock.name === "Night");
    const daytime = before.clocks.find((clock) => clock.name === "Daytime");
    const weekday = before.dayTemplates.find((template) => template.name === "Weekday");
    const weekend = before.dayTemplates.find((template) => template.name === "Weekend");
    if (!night || !daytime || !weekday || !weekend) throw new Error("the station has two clocks and two days");
    // The clocks that are put away are not offered to a day.
    expect(clockChoices(before.clocks, "").map((choice) => choice.name)).toEqual(["Daytime", "Night"]);

    // A new day in its form: the night until nine, the day after it.
    let typed = withStretch({ ...blankDay(), name: " Holiday " });
    const [first, second] = typed.stretches;
    if (first === undefined || second === undefined) throw new Error("the form has two stretches");
    typed = withStretchChange(typed, first.key, { clockId: night.id });
    typed = withStretchChange(typed, second.key, { from: 9, clockId: daytime.id });
    expect(dayProblems(typed)).toEqual({});
    expect((await failure(makeDay(...theirs, dayBodyOf(typed)))).status).toBe(403);
    const made = await makeDay(...at, dayBodyOf(typed));
    expect(made.name).toBe("Holiday");
    expect(templateWords(made, before.clocks)).toBe("Night 00 to 09 · Daytime 09 to 24");
    // What the API answers reads as the form that made it.
    expect(typedDayOf(made).stretches.map((stretch) => [stretch.from, stretch.clockId])).toEqual([
      [0, night.id],
      [9, daytime.id],
    ]);
    expect(isDayChanged(made, typedDayOf(made))).toBe(false);

    // A name another day has is the API's to say, at the name; so is a clock that is not the station's.
    const taken = await failure(makeDay(...at, { ...dayBodyOf(typed), name: "weekend" }));
    expect([taken.status, nameRefused(taken)]).toEqual([409, "This name is in use already at this station."]);
    const stray = await failure(
      makeDay(...at, { name: "Elsewhere", hours: made.hours.map(() => "clk_00000000000000000000000000") }),
    );
    expect(issueWords(stray, "")).toBe("Names something that does not exist at this station.");

    // Nothing plays it yet, so nothing changes with it and it could be removed.
    let now = await readProgramme(...at);
    expect(now.dayTemplates.map((template) => template.name)).toEqual(["Holiday", "Weekday", "Weekend"]);
    expect(isDayFree(made.id, now)).toBe(true);
    expect(daySavingWords(made, now)).toBe(
      "Neither the week nor a special day names this day, so no hour changes with it.",
    );

    // The week said anew: Sunday plays it.
    const week = withWeekday(typedWeekOf(now.week), 6, made.id);
    expect(isWeekChanged(now.week, typedWeekOf(now.week))).toBe(false);
    expect(isWeekChanged(now.week, week)).toBe(true);
    expect((await failure(saveWeek(...theirs, weekBodyOf(week)))).status).toBe(403);
    expect(await saveWeek(...at, weekBodyOf(week))).toEqual(weekBodyOf(week));
    now = await readProgramme(...at);
    expect(templateUseWords(made.id, now)).toBe("Sunday");
    expect(whoPlaysWords(made.id, now)).toBe("Sunday plays this day.");
    expect([hoursAWeek(daytime.id, now), hoursAWeek(night.id, now)]).toEqual([147, 21]);
    // A day the week plays is not removed: the page does not offer it, and the API refuses.
    expect(isDayFree(made.id, now)).toBe(false);
    const held = await failure(removeDay(...at, made.id));
    expect([held.status, held.code]).toEqual([409, "in_use"]);

    // The day changed: daytime from eight.
    const later = withStretchChange(typedDayOf(made), typedDayOf(made).stretches[1]?.key ?? "", { from: 8 });
    expect(isDayChanged(made, later)).toBe(true);
    const saved = await saveDay(...at, made.id, dayBodyOf(later));
    expect(templateWords(saved, now.clocks)).toBe("Night 00 to 08 · Daytime 08 to 24");
    expect((await failure(saveDay(...theirs, made.id, dayBodyOf(later)))).status).toBe(403);
    expect((await failure(saveDay(...at, "dtp_00000000000000000000000000", dayBodyOf(later)))).status).toBe(404);

    // A special day: what the date plays as things stand is said while it is chosen.
    const wednesday = dayFrom(today, 2);
    const friday = dayFrom(today, 11);
    expect(specialDateHint(wednesday, now)).toBe('A Wednesday, which plays "Weekday" in the week.');
    expect(specialChoiceHint({ day: wednesday, templateId: weekday.id }, now)).toBe(
      "That is what a Wednesday plays anyway.",
    );
    expect(specialDateHint(friday, now)).toBe('A special day already, playing "Weekend": saving changes it.');
    expect(specialProblems({ day: dayFrom(today, -1), templateId: made.id }, today)).toEqual({
      day: "That day is over.",
    });
    expect(specialProblems({ day: wednesday, templateId: made.id }, today)).toEqual({});
    const special = specialOf({ day: wednesday, templateId: made.id });
    if (special === null) throw new Error("the special day is complete");
    expect((await failure(saveSpecialDay(...theirs, special))).status).toBe(403);
    expect(await saveSpecialDay(...at, special)).toEqual(special);
    now = await readProgramme(...at);
    expect(specialDayRows(now).map((row) => [row.day, row.template])).toEqual([
      [wednesday, "Holiday"],
      [friday, "Weekend"],
    ]);
    expect(whoPlaysWords(made.id, now)).toBe("Sunday plays this day, and so does 1 special day.");

    // It plays another day after all; a day that does not exist is the API's to refuse.
    const other = { day: wednesday, templateId: weekend.id };
    expect(await saveSpecialDay(...at, other)).toEqual(other);
    const nothing = await failure(saveSpecialDay(...at, { ...other, templateId: "dtp_00000000000000000000000000" }));
    expect(issueWords(nothing, "")).toBe("Names something that does not exist at this station.");
    // Taken out after being asked: the date plays its weekday's day again.
    expect(removeSpecialWords(other, now)).toMatchObject({
      question: `Take ${dayWords(wednesday)} out of the special days?`,
      said: 'It plays "Weekday" again, as every Wednesday. Hours that are planned already keep their plan.',
    });
    expect((await failure(removeSpecialDay(...theirs, wednesday))).status).toBe(403);
    await removeSpecialDay(...at, wednesday);
    expect((await failure(removeSpecialDay(...at, wednesday))).status).toBe(404);

    // The week as it was. A special day that is over is not shown, so it does not hold the day: it goes with it.
    await saveSpecialDay(...at, { day: dayFrom(today, -7), templateId: made.id });
    expect(await saveWeek(...at, before.week)).toEqual(before.week);
    now = await readProgramme(...at);
    expect(now.specialDays).toEqual(before.specialDays);
    expect(isDayFree(made.id, now)).toBe(true);
    expect(removeDayWords(made).question).toBe('Remove "Holiday"?');
    expect((await failure(removeDay(...theirs, made.id))).status).toBe(403);
    await removeDay(...at, made.id);
    expect((await failure(removeDay(...at, made.id))).status).toBe(404);

    // Everything is as it was.
    const last = await readProgramme(...at);
    expect(last.dayTemplates).toEqual(before.dayTemplates);
    expect(last.week).toEqual(before.week);
    expect(last.specialDays).toEqual(before.specialDays);
    expect([hoursAWeek(daytime.id, last), hoursAWeek(night.id, last)]).toEqual([144, 24]);
  });

  test("the rules of the rotation said anew by who programmes the station, and only by them", async () => {
    const [, polder] = scene.stations;
    if (!polder) throw new Error("the scene has two stations");
    programme ??= await addProgramme(app, scene);
    const viewer = browser(app).api;
    await signIn(viewer, { email: scene.viewer.email, password: viewerPassword });
    const owner = browser(app, scene.owner).api;
    const at = [owner, scene.orgId, polder.id] as const;

    // The form opens with what is set, and a form nobody touched says the same back.
    const before = (await readProgramme(...at)).rules;
    const typed = typedRulesOf(before);
    expect(typed).toEqual({ artist: "60", title: "120", spread: "10", dayParts: true });
    expect(isRulesChanged(before, typed)).toBe(false);
    expect(rulesOf(typed)).toEqual(before);

    // The most the form lets through is the most the API takes; one more is refused by both.
    const widest = { artist: "10080", title: "0", spread: "50", dayParts: false };
    expect(rulesProblems(widest)).toEqual({});
    const most = rulesOf(widest);
    if (most === null) throw new Error("the form can be read");
    expect(await saveRules(...at, most)).toEqual(most);
    const set = (await readProgramme(...at)).rules;
    expect(set).toEqual(most);
    expect(ruleRows(set).map((rule) => [rule.value, rule.on])).toEqual([
      ["168 hours apart", true],
      ["Off", false],
      ["Not looked at", false],
      ["Among the first 50 %", true],
    ]);
    expect(rulesOf({ ...widest, artist: "10081" })).toBeNull();
    expect((await failure(saveRules(...at, { ...most, artistSeparationMin: 10_081 }))).status).toBe(400);
    expect(rulesOf({ ...widest, spread: "51" })).toBeNull();
    expect((await failure(saveRules(...at, { ...most, rotationSpreadPct: 51 }))).status).toBe(400);
    expect((await failure(saveRules(...at, { ...most, titleSeparationMin: 1.5 }))).status).toBe(400);
    // What was refused changed nothing, and the table of a form that cannot be read shows what is set.
    expect((await readProgramme(...at)).rules).toEqual(most);
    expect(shownRules(most, { ...widest, artist: "soon", title: "45" })).toEqual({ ...most, titleSeparationMin: 45 });

    // Who only looks reads the rules and changes none; at a station they have no role at, it does not exist.
    const [dune] = scene.stations;
    if (!dune) throw new Error("the scene has a station");
    expect((await readProgramme(viewer, scene.orgId, dune.id)).rules.enforceDayParts).toBe(false);
    expect((await failure(saveRules(viewer, scene.orgId, dune.id, before))).status).toBe(403);
    expect((await failure(saveRules(viewer, scene.orgId, polder.id, before))).status).toBe(404);

    // The station gets back the rules every station starts with.
    expect(await saveRules(...at, before)).toEqual(before);
    expect((await readProgramme(...at)).rules).toEqual(before);
  });

  test("how a station's box plays, said anew by who programmes the station, and only by them", async () => {
    const [dune, polder] = scene.stations;
    if (!dune || !polder) throw new Error("the scene has two stations");
    programme ??= await addProgramme(app, scene);
    const viewer = browser(app).api;
    await signIn(viewer, { email: scene.viewer.email, password: viewerPassword });
    const owner = browser(app, scene.owner).api;
    const at = [owner, scene.orgId, polder.id] as const;

    // A station starts at -18 LUFS with a ceiling of -1 dBTP, its emergency list from the whole library.
    const before = await readPlayoutSettings(...at);
    expect(before).toEqual({ loudnessLufs: -18, peakCeilingDbtp: -1, emergencyCategoryId: null });
    const typed = typedPlayoutOf(before);
    expect(isPlayoutChanged(before, typed)).toBe(false);
    expect(playoutOf(typed)).toEqual(before);

    // The scene's categories as the form offers them, with what lies below each counted.
    const categories = await readCategories(owner, scene.orgId);
    const choices = emergencyChoices(categories);
    expect(choices.map((choice) => choice.name)).toEqual(["Music", "Music / Gold", "Music / Hits"]);
    const gold = choices.find((choice) => choice.name === "Music / Gold");
    if (!gold) throw new Error("the scene has gold");
    expect(choices[0]?.items).toBeGreaterThan(gold.items);

    // The bounds of the form are the API's: the widest it lets through is saved, one past it refused by both.
    const widest = { loudness: "−40", ceiling: "0", category: gold.id };
    expect(playoutProblems(widest, categories)).toEqual({});
    const most = playoutOf(widest);
    if (most === null) throw new Error("the form can be read");
    expect(await savePlayoutSettings(...at, most)).toEqual(most);
    const set = await readPlayoutSettings(...at);
    expect(set).toEqual(most);
    expect(playoutRows(set, categories).map((row) => row.value)).toEqual(["−40 LUFS", "0 dBTP", "Music / Gold"]);
    expect(playoutOf({ ...widest, loudness: "-41" })).toBeNull();
    expect((await failure(savePlayoutSettings(...at, { ...most, loudnessLufs: -41 }))).status).toBe(400);
    expect(playoutOf({ ...widest, ceiling: "0.1" })).toBeNull();
    expect((await failure(savePlayoutSettings(...at, { ...most, peakCeilingDbtp: 0.1 }))).status).toBe(400);
    // A category the library does not have is the API's to say, at the field the form shows it under.
    // An id of the right kind that names nothing: the last letter of Gold's own, changed.
    const nothing = `${gold.id.slice(0, -1)}${gold.id.endsWith("a") ? "b" : "a"}`;
    const unknown = await failure(savePlayoutSettings(...at, { ...most, emergencyCategoryId: nothing }));
    expect(unknown.status).toBe(400);
    expect(issueWords(unknown, "emergencyCategoryId")).toBe("This category is not in the library.");
    expect(await readPlayoutSettings(...at)).toEqual(most);

    // Who only looks reads how the box plays and changes nothing; at a station they have no role at, it does not exist.
    expect(await readPlayoutSettings(viewer, scene.orgId, dune.id)).toEqual(before);
    expect((await failure(savePlayoutSettings(viewer, scene.orgId, dune.id, most))).status).toBe(403);
    expect((await failure(readPlayoutSettings(viewer, scene.orgId, polder.id))).status).toBe(404);

    // The station gets back what every station starts with.
    expect(await savePlayoutSettings(...at, before)).toEqual(before);
    expect(await readPlayoutSettings(...at)).toEqual(before);
  });

  test("what a station plays now: nothing without a plan or a box, then an hour as its box tells it", async () => {
    const [dune, polder] = scene.stations;
    if (!dune || !polder) throw new Error("the scene has two stations");
    const owner = browser(app, scene.owner).api;
    const second = 1000;
    const minute = 60 * second;

    // A station with no box and no schedule.
    const bare = await readOnAir(owner, scene.orgId, polder.id);
    expect(bare).toMatchObject({ box: null, current: null, next: [] });
    expect(bare.hour).toMatchObject({ scheduled: false, rows: [] });

    programme ??= await addProgramme(app, scene);
    const { hourStartsAt } = programme;
    const at = (intoHourMs: number): string => new Date(hourStartsAt + intoHourMs).toISOString();
    await boxPlaysTo(app, scene, programme, 23 * minute + 7 * second);
    const seen = await readOnAir(owner, scene.orgId, dune.id);
    const now = Date.parse(seen.now);
    expect(seen.now).toBe(at(23 * minute + 7 * second));
    // All its audio here, as the scene's box last told.
    expect(seen.box).toMatchObject({ id: scene.boxId, name: "Studio rack", lastSeenAt: seen.now, heard: true });
    expect(seen.box?.audio).toMatchObject({ wanted: 840, missing: 0 });
    expect(seen.hour).toMatchObject({ startsAt: at(0), endsAt: at(60 * minute), scheduled: true });

    // The fifth song is on air, two minutes and forty-one seconds in.
    expect(seen.current).toEqual({
      kind: "item",
      part: "clip",
      content: "song",
      title: "Harbour Wall",
      artists: ["The Tidelines"],
      category: "Gold",
      of: null,
      startedAt: at(20 * minute + 26 * second),
      endsAt: at(24 * minute + 40 * second),
      cut: false,
      introMs: 12 * second,
      audio: { fileId: expect.any(String), fromMs: 300, untilMs: 254_300 },
    });
    if (seen.current === null) throw new Error("nothing is on air");
    expect(kindWords(seen.current)).toBe("Music · Gold");
    const progress = progressOf(seen.current, now);
    expect(progress).toMatchObject({ elapsedMs: 161 * second, totalMs: 254 * second, leftMs: 93 * second });
    expect(remainingWords(progress.leftMs ?? 0)).toBe("−1:33");

    // What comes next leaves out the song without audio, and the song that stands in reserve
    // before the ident: nobody but the box knows whether it will play. The ident keeps its time.
    expect(seen.next.map((row) => [row.title, row.expectedAt, row.start])).toEqual([
      ["Glass Kites", at(24 * minute + 40 * second), "follow"],
      ["Station ident", at(30 * minute), "fixed"],
      ["Second Wind", at(30 * minute + 5 * second), "follow"],
    ]);

    const rows = seen.hour.rows;
    const rowAt = (index: number) => {
      const row = rows[index];
      if (row === undefined) throw new Error(`the hour has no row ${index}`);
      return row;
    };
    expect(rows).toHaveLength(21);
    expect(rows.slice(0, 9).map((row) => [row.title, row.content, stateWords(row, true).word])).toEqual([
      ["Time signal", "jingle", "Played"],
      ["News", "news", "Played"],
      ["After the news", "spot", "Played"],
      ["Low Tide", "song", "Played"],
      ["Dance Hall Sunday", "song", "Played"],
      ["Northbound", "song", "Played"],
      ["Salt and Neon", "song", "Played"],
      ["Harbour Wall", "song", "LIVE"],
      ["Paper Boats", "song", "No audio"],
    ]);
    // The news and the break say how long they were on air, all their clips together.
    expect(rows[1]).toMatchObject({ startedAt: at(5 * second), playedMs: 2 * minute + 57 * second });
    expect(rows[2]).toMatchObject({ startedAt: at(3 * minute + 2 * second), playedMs: 48 * second });
    expect(rows[10]).toMatchObject({ title: "Ferris Wheel Summer", reserve: true, expectedAt: null });
    expect(stateWords(rowAt(10), true).word).toBe("Reserve");
    expect(rows[11]).toMatchObject({ title: "Station ident", state: "queued", start: "fixed" });
    expect(stateWords(rowAt(7), false).word).toBe("Last heard");

    // The next song takes over; the one without audio was passed over.
    await boxPlaysTo(app, scene, programme, 24 * minute + 45 * second);
    const after = await readOnAir(owner, scene.orgId, dune.id);
    expect(after.current).toMatchObject({ title: "Glass Kites", startedAt: at(24 * minute + 40 * second) });
    expect(after.hour.rows[7]).toMatchObject({ title: "Harbour Wall", state: "played", playedMs: 254 * second });
    expect(after.hour.rows[8]).toMatchObject({ title: "Paper Boats", state: "skipped", problem: "no_audio" });

    // A minute and a second without a word from the box: what it said last still shows.
    app.advance(61 * second);
    const quiet = await readOnAir(owner, scene.orgId, dune.id);
    expect(quiet.box).toMatchObject({ heard: false, lastSeenAt: after.now });
    expect(quiet.current).toMatchObject({ title: "Glass Kites" });
  });

  test("a station's play log: the hour as its box reported it, play by play, and a day without plays says why", async () => {
    const [dune, polder] = scene.stations;
    if (!dune || !polder) throw new Error("the scene has two stations");
    if (programme === null) throw new Error("the box has played an hour");
    const owner = browser(app, scene.owner).api;
    const viewer = browser(app).api;
    await signIn(viewer, { email: scene.viewer.email, password: viewerPassword });
    const second = 1000;
    const minute = 60 * second;
    const zone = dune.timezone;
    const { hourStartsAt } = programme;
    const now = app.now();
    const today = todayAt(now, zone);
    const at = (intoHourMs: number): string => new Date(hourStartsAt + intoHourMs).toISOString();
    const time = (intoHourMs: number): string => wallClock(new Date(hourStartsAt + intoHourMs), zone).time;

    const log = await readLog(owner, scene.orgId, dune.id, today);
    expect([log.day, log.timeZone, log.now, log.more]).toEqual([today, zone, now.toISOString(), false]);
    expect(log.hours).toHaveLength(24);
    // The log is what has left the air: the song on air is not in it yet.
    expect([log.first, log.newest]).toEqual([at(0), at(20 * minute + 26 * second)]);

    // The hours that have started are listed, and the one on air opens.
    const hours = startedHours(logHours(log), now.getTime());
    const open = chosenLogHour(hours, undefined, now.getTime());
    if (open === null) throw new Error("the day has an hour on air");
    expect(hours.at(-1)).toBe(open);
    expect(open.startsAt).toBe(at(0));
    expect(hours.filter((hour) => hour.plays.length > 0)).toEqual([open]);
    expect([hourSaid(open), hourSaid(hours[0] ?? open)]).toEqual(["11 plays", "Nothing"]);
    expect(chosenLogHour(hours, hours[0]?.key, now.getTime())).toBe(hours[0] ?? null);

    // Every clip that sounded is a line: a bulletin under its feed's name, a spot under its own.
    const gaps = gapsOf(log.plays);
    expect(gaps).toEqual([]);
    const lines = logRows(open, gaps).map((row) =>
      row.kind === "gap"
        ? "nothing"
        : [
            wallClock(new Date(row.play.startedAt), zone).time,
            playTitle(row.play),
            artistWords(row.play.artists),
            row.play.playedMs === null ? null : lengthWords(row.play.playedMs),
            row.play.content,
          ],
    );
    expect(lines).toEqual([
      [time(0), "Time signal", null, "0:05", "jingle"],
      [time(5 * second), "News intro", null, "0:05", "jingle"],
      [time(10 * second), "News", null, "2:52", "news"],
      [time(3 * minute + 2 * second), "Ads open", null, "0:03", "jingle"],
      [time(3 * minute + 5 * second), "Bakery spring", null, "0:20", "spot"],
      [time(3 * minute + 25 * second), "Bike shop open day", null, "0:25", "spot"],
      [time(3 * minute + 50 * second), "Low Tide", "The Breakwaters", "3:58", "song"],
      [time(7 * minute + 48 * second), "Dance Hall Sunday", "Rosa and the Regulars", "4:21", "song"],
      [time(12 * minute + 9 * second), "Northbound", "Callum Reyes", "4:02", "song"],
      [time(16 * minute + 11 * second), "Salt and Neon", "Mila Verstraete", "4:15", "song"],
      [time(20 * minute + 26 * second), "Harbour Wall", "The Tidelines", "4:14", "song"],
    ]);
    expect(open.plays.map((play) => [play.kind, play.part, play.ending, play.source])).toEqual([
      ["item", "clip", "complete", "box"],
      ["item", "intro", "complete", "box"],
      ["bulletin", "bulletin", "complete", "box"],
      ...Array.from({ length: 8 }, () => ["item", "clip", "complete", "box"]),
    ]);
    // A bulletin is no item of the library; everything else leads to its item.
    expect(open.plays.map((play) => play.itemId === null)).toEqual([
      false,
      false,
      true,
      ...Array<boolean>(8).fill(false),
    ]);
    expect(open.plays.flatMap((play) => playMarks(play))).toEqual([]);
    expect(logNotes(open, gaps, zone)).toEqual([]);

    const figures = hourFigures(open.plays);
    expect(
      [figures.all, figures.music, figures.ads, figures.bulletins, figures.other].map((sum) => [
        sum.count,
        lengthWords(sum.ms),
      ]),
    ).toEqual([
      [11, "24:40"],
      [5, "20:50"],
      [2, "0:45"],
      [1, "2:52"],
      [3, "0:13"],
    ]);
    expect(logParts(log.plays, open).map((part) => part.type)).toEqual([
      "jingles",
      "jingles",
      "news",
      "jingles",
      "ads",
      "ads",
      ...Array.from({ length: 5 }, () => "music" as const),
    ]);
    expect(logParts(log.plays, open).at(-1)).toEqual({
      from: (20 * minute + 26 * second) / (60 * minute),
      to: (24 * minute + 40 * second) / (60 * minute),
      type: "music",
    });
    expect(daySaid(log.plays, gaps)).toEqual(["11 plays", "5 songs", "2 spots", "1 bulletin"]);

    // Anyone who sees the station reads its log, and nobody a station they have no role at.
    expect((await readLog(viewer, scene.orgId, dune.id, today)).plays).toEqual(log.plays);
    expect((await failure(readLog(viewer, scene.orgId, polder.id, today))).status).toBe(404);
    expect((await failure(readLog(owner, scene.orgId, dune.id, "yesterday"))).status).toBe(400);

    // A day without plays says why: before the log starts, still to come, or nothing ever aired.
    const before = await readLog(owner, scene.orgId, dune.id, dayFrom(today, -1));
    expect([before.plays, before.first]).toEqual([[], at(0)]);
    expect(emptyLogWords(before, today)).toEqual({
      title: `The log starts on ${dayWords(today)}`,
      text: "Nothing was written down before that day.",
      firstDay: today,
    });
    const tomorrow = await readLog(owner, scene.orgId, dune.id, dayFrom(today, 1));
    expect(tomorrow.plays).toEqual([]);
    expect(emptyLogWords(tomorrow, today).title).toBe("This day is still to come");
    const bare = await readLog(owner, scene.orgId, polder.id, today);
    expect([bare.plays, bare.first, bare.newest]).toEqual([[], null, null]);
    expect(emptyLogWords(bare, today).title).toBe("Nothing has been on air yet");
  });

  test("how a station sounded: a week of which the log has twenty-five minutes, with nothing to look at", async () => {
    const [dune, polder] = scene.stations;
    if (!dune || !polder) throw new Error("the scene has two stations");
    if (programme === null) throw new Error("the box has played an hour");
    const owner = browser(app, scene.owner).api;
    const viewer = browser(app).api;
    await signIn(viewer, { email: scene.viewer.email, password: viewerPassword });
    const second = 1000;
    const minute = 60 * second;
    const zone = dune.timezone;
    const { hourStartsAt } = programme;
    const now = app.now();
    const today = todayAt(now, zone);
    const at = (intoHourMs: number): string => new Date(hourStartsAt + intoHourMs).toISOString();
    const time = (intoHourMs: number): string => wallClock(new Date(hourStartsAt + intoHourMs), zone).time;

    const from = periodFrom(today, 7);
    const report = await readQuality(owner, scene.orgId, dune.id, from, 7);
    expect([report.from, report.days, report.to, report.timeZone, report.now, report.more]).toEqual([
      from,
      7,
      today,
      zone,
      now.toISOString(),
      false,
    ]);
    // The log is what has left the air: from the first clip to the end of the last that ended.
    const logged = 24 * minute + 40 * second;
    const span = { from: at(0), to: at(logged) };
    expect([report.log, report.covered]).toEqual([span, span]);
    expect(report.byDay.map((day) => day.day)).toEqual(Array.from({ length: 7 }, (_, index) => dayFrom(from, index)));
    const nothing = {
      coveredMs: 0,
      gaps: 0,
      gapMs: 0,
      emergencies: 0,
      emergencyMs: 0,
      bulletins: 0,
      stale: 0,
      fallbacks: 0,
      missing: 0,
      starts: 0,
      late: 0,
      notStarted: 0,
      broken: 0,
    };
    // The hour is still on air: its plan is not held against the log before the log reaches over all of it.
    expect(report.totals).toEqual({ ...nothing, coveredMs: logged, bulletins: 1 });
    expect([report.gaps, report.emergencies, report.bulletins, report.starts, report.broken]).toEqual([
      [],
      [],
      [],
      [],
      [],
    ]);
    expect(nothingJudgedWords(report, today)).toBeNull();
    expect(toLookAt(report.totals)).toBe(0);
    expect(verdictOf(report.totals)).toEqual({
      tone: "ok",
      title: "Nothing to look at in these days",
      text: "No gap in the log, the emergency list never played, the one bulletin was fresh and no file broke on air.",
    });
    expect(
      qualityFigures(report.totals, report.days).map((figure) => [figure.label, figure.value, figure.note]),
    ).toEqual([
      ["In the log", "24 min", "of 7 days"],
      ["Gaps", "0", "no time without a play"],
      ["Emergency list", "0", "never on air"],
      ["Bulletins", "1", "all fresh"],
      ["Timed starts", "0", "none to judge"],
      ["Broken files", "0", "none broke on air"],
    ]);
    const dayName = wallClock(new Date(hourStartsAt), zone).day;
    expect(reachWords(report)).toEqual([
      `The box's log has these days from ${dayName} ${time(0)} to ${dayName} ${time(logged)}: 24 min.`,
      "Nothing before the box's first play is judged, and nothing after its newest.",
    ]);
    const rows = qualityDayRows(report, today);
    expect(rows.map((row): string => row.standing)).toEqual([...Array<string>(6).fill("none"), "clean"]);
    expect(rows.at(-1)).toEqual({
      day: today,
      name: dayName,
      today: true,
      standing: "clean",
      logged: "24 min",
      gaps: null,
      emergencies: null,
      bulletins: null,
      starts: null,
      broken: null,
    });
    expect(qualityEvents(report)).toEqual([]);

    // Anyone who sees the station reads the report, and nobody a station they have no role at.
    expect((await readQuality(viewer, scene.orgId, dune.id, from, 7)).totals).toEqual(report.totals);
    expect((await failure(readQuality(viewer, scene.orgId, polder.id, from, 7))).status).toBe(404);
    expect((await failure(readQuality(owner, scene.orgId, dune.id, "last week", 7))).status).toBe(400);
    expect((await failure(readQuality(owner, scene.orgId, dune.id, from, 32))).status).toBe(400);

    // Days with nothing to judge say why: before the log starts, or nothing ever aired.
    const before = await readQuality(owner, scene.orgId, dune.id, periodFrom(dayFrom(today, -1), 14), 14);
    expect([before.log, before.covered, before.totals]).toEqual([span, null, nothing]);
    expect(nothingJudgedWords(before, today)).toEqual({
      title: `The log starts on ${dayWords(today)}`,
      text: "Nothing was written down before that day, so there is nothing to judge.",
      until: today,
      go: "Go to the first days of the log",
    });
    const bare = await readQuality(owner, scene.orgId, polder.id, from, 7);
    expect([bare.log, bare.covered]).toEqual([null, null]);
    expect(nothingJudgedWords(bare, today)?.title).toBe("Nothing has been on air yet");
  });

  test("looking something up in a station's log: every time a title, an artist or a bulletin aired, and why nothing shows", async () => {
    const [dune, polder] = scene.stations;
    if (!dune || !polder) throw new Error("the scene has two stations");
    if (programme === null) throw new Error("the box has played an hour");
    const owner = browser(app, scene.owner).api;
    const viewer = browser(app).api;
    await signIn(viewer, { email: scene.viewer.email, password: viewerPassword });
    const second = 1000;
    const minute = 60 * second;
    const zone = dune.timezone;
    const { hourStartsAt } = programme;
    const now = app.now();
    const today = todayAt(now, zone);
    const at = (intoHourMs: number): string => new Date(hourStartsAt + intoHourMs).toISOString();
    const time = (intoHourMs: number): string => wallClock(new Date(hourStartsAt + intoHourMs), zone).time;
    const plain: SearchAsked = { q: "", item: null, days: null, page: 1 };
    const find = (asked: Partial<SearchAsked>, as = owner, station = dune) =>
      searchLog(as, scene.orgId, station.id, logSearchAsked({ ...plain, ...asked }, today));

    // Words from the artist and the title together find the song, with when it aired.
    const found = await find({ q: "Breakwaters low" });
    expect([found.q, found.words, found.item, found.from, found.to, found.timeZone, found.now]).toEqual([
      "Breakwaters low",
      ["breakwaters", "low"],
      null,
      null,
      null,
      zone,
      now.toISOString(),
    ]);
    const aired = at(3 * minute + 50 * second);
    expect([found.total, found.first, found.newest]).toEqual([1, aired, aired]);
    expect(foundWords(found, plain)).toEqual({
      title: "1 play",
      text: `It aired on ${dayWords(today)} at ${clockTime(new Date(aired), zone)}.`,
    });
    const [row] = foundRows(found);
    if (!row) throw new Error("the song is in the log");
    expect([row.day, row.time, row.log.day, playTitle(row.play), artistWords(row.play.artists)]).toEqual([
      dayWords(today),
      time(3 * minute + 50 * second),
      today,
      "Low Tide",
      "The Breakwaters",
    ]);
    // The hour it leads to is the hour of the log the box played.
    const open = logHours(await readLog(owner, scene.orgId, dune.id, today)).find((hour) => hour.plays.length > 0);
    expect(row.log.hour).toBe(open?.key ?? "");

    // A bulletin goes by its feed's name; a jingle that has the word is found beside it, the newest first.
    const news = await find({ q: "news", days: 7 });
    expect([news.from, news.to]).toEqual([dayFrom(today, -6), today]);
    expect(foundRows(news).map((line) => [line.time, playTitle(line.play), line.play.kind])).toEqual([
      [time(10 * second), "News", "bulletin"],
      [time(5 * second), "News intro", "item"],
    ]);
    expect(foundWords(news, { days: 7 })).toEqual({
      title: "2 plays in the last 7 days",
      text: `The first on ${dayWords(today)} at ${clockTime(new Date(at(5 * second)), zone)}, the newest on ${dayWords(today)} at ${clockTime(new Date(at(10 * second)), zone)}.`,
    });

    // One item by its id is named, and has its own plays alone.
    const itemId = row.play.itemId;
    if (itemId === null) throw new Error("a song is an item of the library");
    const one = await find({ item: itemId });
    expect(one.item).toEqual({
      id: itemId,
      kind: "song",
      title: "Low Tide",
      artists: ["The Breakwaters"],
      archived: false,
    });
    expect(one.item === null ? null : itemSaid(one.item)).toBe("Low Tide by The Breakwaters");
    expect(one.plays).toEqual(found.plays);
    const beside = await find({ item: itemId, q: "regulars" });
    expect(nothingFoundWords(beside, { ...plain, item: itemId, q: "regulars" })).toMatchObject({
      title: "Nothing like that aired",
      go: { label: "Look for the words alone" },
    });

    // What never aired says so, and a page past the last one leads back.
    const never = await find({ q: "zeppelin", days: 30 });
    expect([never.total, never.first, never.newest, never.plays]).toEqual([0, null, null, []]);
    expect(nothingFoundWords(never, { ...plain, q: "zeppelin", days: 30 })).toMatchObject({
      title: "Nothing like that aired in the last 30 days",
      go: { label: "Look in all the log" },
    });
    const past = await find({ q: "news", page: 3 });
    expect([past.total, past.plays]).toEqual([2, []]);
    expect(nothingFoundWords(past, { ...plain, q: "news", page: 3 }).title).toBe("There is no such page");

    // Anyone who sees the station looks things up in its log, and nobody at a station they have no role at.
    expect((await find({ q: "news" }, viewer)).plays).toEqual((await find({ q: "news" })).plays);
    expect((await failure(find({ q: "news" }, viewer, polder))).status).toBe(404);
    expect((await find({ q: "news" }, owner, polder)).total).toBe(0);
    expect((await failure(find({})))?.status).toBe(400);
  });

  // From here on Radio Dune has clients and campaigns: every screen of its hours shows spots.
  test("a station's ad breaks: a day hour by hour, whose spots stand where, and what to look at", async () => {
    const [dune, polder] = scene.stations;
    if (!dune || !polder) throw new Error("the scene has two stations");
    const owner = browser(app, scene.owner).api;
    const viewer = browser(app).api;
    await signIn(viewer, { email: scene.viewer.email, password: viewerPassword });
    const zone = dune.timezone;
    const second = 1000;
    const minute = 60 * second;

    // A station whose hours play no clock has no breaks.
    const bare = await readBreaks(owner, scene.orgId, polder.id, todayAt(app.now(), polder.timezone));
    expect(bare.breaks).toEqual([]);
    expect(breakRows(bare, breakColumns(bare, "en"), "en")).toEqual([]);

    programme ??= await addProgramme(app, scene);
    const { day } = await addAds(app, scene, programme);
    const today = todayAt(app.now(), zone);

    // The day after tomorrow has no schedule: its hours take their breaks from the clock, two each.
    const view = await readBreaks(owner, scene.orgId, dune.id, day);
    const columns = breakColumns(view, "en");
    expect(columns.map((column) => [column.title, column.limits])).toEqual([
      ["After the news", "Up to 3 spots, 1:30"],
      ["After the ident", "Up to 4 spots, 2:00"],
    ]);
    const rows = breakRows(view, columns, "en");
    expect(rows.map((row) => row.key)).toEqual(Array.from({ length: 24 }, (_, hour) => String(hour)));
    expect(rows.every((row) => !row.started && row.cells.every((cell) => cell !== null))).toBe(true);
    const cell = (hour: number, column: number) => {
      const found = rows[hour]?.cells[column];
      if (found === undefined || found === null) throw new Error(`hour ${hour} has no break ${column}`);
      return found;
    };
    // Which spot comes first in a break is the planner's to say: the names are compared in a fixed order.
    const names = (hour: number, column: number): string[] => cell(hour, column).names.toSorted();
    expect(names(6, 0)).toEqual([]);
    expect(names(7, 0)).toEqual(["Crumb and Crust"]);
    expect(names(8, 0)).toEqual(["Crumb and Crust", "Wheelhouse Cycles"]);
    expect(names(12, 0)).toEqual(["Spoke and Saddle", "Wheelhouse Cycles"]);
    expect(names(18, 0)).toEqual(["Wheelhouse Cycles"]);
    expect(names(19, 0)).toEqual([]);
    expect(names(8, 1)).toEqual([]);
    expect(names(9, 1)).toEqual(["Café Luna"]);
    expect(names(10, 1)).toEqual(["Café Luna", "Radio Dune in your pocket"]);
    expect(names(16, 1)).toEqual(["Café Luna", "Clearview Opticians"]);
    expect([cell(12, 0).count, cell(12, 0).nr, cell(16, 1).count, cell(16, 1).nr]).toEqual(["2/3", 1, "2/4", 2]);

    const stats = dayStats(view, true);
    expect(stats).toEqual({
      breaks: 48,
      used: 21,
      spots: 28,
      clients: 5,
      ownSpots: 1,
      spotMs: 10 * minute + 10 * second,
      maxMs: 84 * minute,
      toCome: null,
      flagged: 4,
    });
    expect(clientsWords(stats, "en")).toBe("5 advertisers and 1 of the station's own");
    expect(emptyWords(stats, "en")).toBe("27 empty");

    // Nothing in the address: the first break with spots opens. The day has no schedule yet.
    const first = chosenBreak(rows, columns, undefined, undefined);
    if (first === null) throw new Error("no break opens");
    expect(breakHeading(first, zone)).toBe("07:00 · After the news");
    expect(first.cell.of).toMatchObject({ scheduled: false, plannedAt: null, started: false });
    expect(standingWords(first.cell.of, zone, "en")).toBe(
      "The hour has no schedule yet: the ad break plays where the hour's clock puts it",
    );
    expect(filledWords(first.cell.of, "en")).toBe("1 of 3 spots · 0:20 of 1:30");
    expect(roomWords(first.cell.of, "en")).toBe("2 places and 1:10 free");
    expect(spotLines(first.cell.of, view, zone, "en")).toEqual([
      {
        id: expect.any(String),
        place: 1,
        title: "Bakery spring",
        code: "CP1",
        client: "Crumb and Crust",
        sector: "Bakeries",
        campaign: "Fresh every morning",
        lengthMs: 20 * second,
        checks: [],
      },
    ]);
    // The break after the news opens with a tune; the one after the ident has none.
    expect(view.breakTypes[first.cell.of.breakTypeId]).toEqual({
      name: "After the news",
      opensWith: { title: "Ads open", lengthMs: 3 * second },
      closesWith: null,
      archived: false,
    });
    expect(view.breakTypes[cell(9, 1).of.breakTypeId]).toMatchObject({ opensWith: null, closesWith: null });

    // Two bike shops in one break: the one booked last gave up its wish to stand apart.
    const noon = chosenBreak(rows, columns, "12", 1);
    if (noon === null) throw new Error("no break at noon");
    expect(breakNotes(noon.cell.of, view, "en")).toEqual([
      "Spoke and Saddle shares the ad break with a spot of the same sector.",
    ]);
    const saddle = spotLines(noon.cell.of, view, zone, "en").find((line) => line.client === "Spoke and Saddle");
    expect(saddle).toMatchObject({ title: "Winter service", sector: "Bike shops", campaign: "Winter service" });
    expect(saddle?.checks).toEqual([{ word: "Same sector twice", tone: "warning" }]);

    // A spot that was booked before its audio arrived: the plan has it, and says the box will not play it.
    const four = chosenBreak(rows, columns, "16", 2);
    if (four === null) throw new Error("no second break at four");
    expect(breakHeading(four, zone)).toBe("16:00 · After the ident");
    expect(Object.values(view.problems)).toEqual(["no_audio"]);
    expect(breakNotes(four.cell.of, view, "en")).toEqual([
      "Clearview Opticians will not play: no audio is stored for it.",
    ]);
    const optician = spotLines(four.cell.of, view, zone, "en").find((line) => line.title === "Two for one");
    expect(optician).toMatchObject({ client: "Clearview Opticians", sector: null, lengthMs: 35 * second });
    expect(optician?.checks).toEqual([{ word: "No audio", tone: "warning" }]);

    // The station's own promo, put there by hand and locked: it is nobody's.
    const ten = chosenBreak(rows, columns, "10", 2);
    if (ten === null) throw new Error("no second break at ten");
    const promo = spotLines(ten.cell.of, view, zone, "en").find((line) => line.title === "Radio Dune in your pocket");
    expect(promo).toMatchObject({ client: null, sector: null, campaign: null, code: null, lengthMs: 10 * second });
    expect(promo?.checks).toEqual([
      { word: "Placed by hand", tone: "neutral" },
      { word: "Locked", tone: "neutral" },
    ]);
    expect(filledWords(ten.cell.of, "en")).toBe("2 of 4 spots · 0:25 of 2:00");

    // A break nobody booked: it will not play. An address that names no break opens the first.
    const three = chosenBreak(rows, columns, "3", 1);
    expect(three?.cell.of.spots).toEqual([]);
    expect(three && standingWords(three.cell.of, zone, "en")).toBe("Empty: it will not play");
    expect(chosenBreak(rows, columns, "77", 9)).toEqual(first);

    // Who has no part in the ads reads the same breaks, with the spots by their own titles.
    const plain = await readBreaks(viewer, scene.orgId, dune.id, day);
    expect([plain.campaigns, plain.advertisers, plain.sectors]).toEqual([{}, {}, {}]);
    const plainRows = breakRows(plain, breakColumns(plain, "en"), "en");
    expect(plainRows[12]?.cells[0]?.names.toSorted()).toEqual(["Bike shop open day", "Winter service"]);
    expect(plainRows[12]?.cells[0]?.notes).toBe(1);
    expect(dayStats(plain, false)).toMatchObject({ spots: 28, clients: null, ownSpots: null, flagged: 4 });
    expect(clientsWords(dayStats(plain, false), "en")).toBeNull();
    const plainNoon = chosenBreak(plainRows, breakColumns(plain, "en"), "12", 1);
    if (plainNoon === null) throw new Error("no break at noon");
    expect(breakNotes(plainNoon.cell.of, plain, "en")).toEqual([
      "Winter service shares the ad break with a spot of the same sector.",
    ]);
    expect(spotLines(plainNoon.cell.of, plain, zone, "en").map((line) => [line.client, line.campaign])).toEqual([
      [null, null],
      [null, null],
    ]);

    // Tomorrow was generated before the second break came into the clock: it keeps the breaks it has.
    const tomorrow = await readBreaks(owner, scene.orgId, dune.id, dayFrom(today, 1));
    const stored = breakColumns(tomorrow, "en");
    expect(stored.map((column) => column.title)).toEqual(["After the news"]);
    const storedRows = breakRows(tomorrow, stored, "en");
    expect(storedRows).toHaveLength(24);
    const eight = chosenBreak(storedRows, stored, "8", 1);
    if (eight === null) throw new Error("tomorrow has no break at eight");
    expect(eight.cell.names.toSorted()).toEqual(["Crumb and Crust", "Wheelhouse Cycles"]);
    expect(eight.cell.of).toMatchObject({ scheduled: true, started: false });
    // The schedule gives it a time, and the hour's entry is as long as its tune and its spots.
    expect(standingWords(eight.cell.of, zone, "en")).toMatch(/^Planned at 08:0\d:\d\d$/);
    expect(eight.cell.of.lengthMs).toBe(48 * second);
    expect(dayStats(tomorrow, true)).toMatchObject({ breaks: 24, toCome: null, clients: 3, ownSpots: 0 });

    // Today the hours that started stay as they were, and what is still to come is counted apart.
    // The hours before the station's first schedule played nothing: they had no breaks to show.
    const told = await readBreaks(owner, scene.orgId, dune.id, today);
    expect(told.breaks.some((one) => one.started && !one.scheduled)).toBe(true);
    const now = shownBreaks(told);
    const nowColumns = breakColumns(now, "en");
    expect(nowColumns.map((column) => column.title)).toEqual(["After the news"]);
    const nowRows = breakRows(now, nowColumns, "en");
    expect(nowRows.every((row) => row.cells[0]?.of.scheduled === true)).toBe(true);
    const running = nowRows.findLast((row) => row.started);
    const next = chosenBreak(nowRows, nowColumns, undefined, undefined);
    if (running === undefined || next === null) throw new Error("today has no hour on air");
    expect(running.cells[0]?.names.toSorted()).toEqual(["Crumb and Crust", "Wheelhouse Cycles"]);
    expect(running.cells[0] && standingWords(running.cells[0].of, zone, "en")).toBe("On air or over");
    expect(running.cells[0] && roomWords(running.cells[0].of, "en")).toBeNull();
    expect(next.row.started).toBe(false);
    expect(Date.parse(next.row.startsAt)).toBe(Date.parse(running.startsAt) + 60 * minute);
    expect(next.cell.names).toEqual(["Wheelhouse Cycles"]);
    expect(dayStats(now, true)).toMatchObject({ breaks: nowRows.length, used: 9, spots: 12, toCome: 10 });

    // Another organisation's station does not exist.
    const stranger = await failure(readBreaks(owner, scene.orgId, "stn_00000000000000000000000000", day));
    expect(stranger.status).toBe(404);
  });

  test("a station's campaigns: what is booked for whom, what each asks and where its plays stand", async () => {
    const [dune, polder] = scene.stations;
    if (!dune || !polder) throw new Error("the scene has two stations");
    const owner = browser(app, scene.owner).api;
    const today = todayAt(app.now(), dune.timezone);
    const monday = mondayOf(today);

    // Nothing is asked that the breaks page does not ask too: the book, the break types, a week of breaks.
    const book = await readAdsBook(owner, scene.orgId);
    const { breakTypes } = await readProgramme(owner, scene.orgId, dune.id);
    const week = await readBreaksFrom(owner, scene.orgId, dune.id, monday, 7);
    const names = namesOf(book);
    const plays = playCounts(week);
    const here = campaignsAt(book.campaigns, dune.id);
    const at = { stationId: dune.id, today, names, breakTypes, plays };
    // The story starts on whichever Monday comes next: its dates are told from today.
    const on = (days: number): string => dateWords(dayFrom(today, days), today);
    const fromTo = (first: number, last: number): string => runsWords(dayFrom(today, first), dayFrom(today, last));

    // The campaign of the second station alone is not this station's; the one nobody finished is everybody's.
    expect(book.campaigns).toHaveLength(13);
    expect(showCounts(here, today)).toEqual({ live: 8, ending: 1, over: 2, all: 10 });
    expect(
      campaignsAt(book.campaigns, polder.id)
        .map((campaign) => campaign.name)
        .toSorted(),
    ).toEqual(["Back to school", "Polder mornings", "Reading week", "Spring collection", "Summer season"]);

    // What runs first, the soonest to end on top; then what is to come; then what is over.
    const rows = campaignRows(here, "all", at, "en");
    expect(rows.map((row) => [row.name, row.state.word, row.state.ends])).toEqual([
      ["Weekend rides", "Running", "Ends in 6 days"],
      ["Brunch", "Running", null],
      ["Fresh every morning", "Running", null],
      ["Open day", "Running", null],
      ["Two for one", "Running", null],
      ["Winter service", "Running", null],
      ["Spring collection", `Starts ${on(21)}`, null],
      ["Back to school", `Starts ${on(45)}`, null],
      ["Harvest loaf", "Cancelled", null],
      ["Summer terrace", `Ended ${on(-44)}`, null],
    ]);
    const row = (name: string) => {
      const found = rows.find((one) => one.name === name);
      if (found === undefined) throw new Error(`no campaign ${name}`);
      return found;
    };
    const booked = (name: string) => {
      const found = here.find((one) => one.name === name);
      if (found === undefined) throw new Error(`no campaign ${name}`);
      return found;
    };
    expect(row("Open day")).toMatchObject({
      client: { name: "Wheelhouse Cycles", sector: "Bike shops", archived: false },
      spots: "Bike shop open day · 0:25",
      rules: [{ asks: "11 a day · After the news", hours: "08–18" }],
      runs: fromTo(0, 60),
      notes: [],
    });
    expect(row("Weekend rides")).toMatchObject({
      rules: [{ asks: "3 at the weekend · After the ident", hours: "10 11 14" }],
      plays: 6,
      runs: fromTo(-21, 6),
    });
    // Booked before its audio came, three weeks off, or not finished: each says what is in its way.
    expect(row("Two for one").notes.map((note) => note.badge)).toEqual(["No audio"]);
    expect(row("Spring collection")).toMatchObject({
      client: { name: "Clearview Opticians", sector: null },
      // The spot that plays most names the campaign in the list.
      spots: "New frames · 0:20 and 1 more",
      rules: [{ asks: "4 on weekdays, 2 at the weekend · Any ad break", hours: "07–18" }],
      plays: null,
    });
    expect(row("Spring collection").notes.map((note) => note.badge)).toEqual(["No audio"]);
    expect(row("Back to school")).toMatchObject({ spots: "No spot yet", rules: [], plays: null });
    expect(row("Back to school").notes.map((note) => note.badge)).toEqual(["No spot", "No airing plan"]);
    // What is over plays nothing, and nothing is said against it.
    expect(row("Harvest loaf")).toMatchObject({ plays: null, notes: [] });
    expect(row("Summer terrace")).toMatchObject({ plays: null, notes: [], runs: fromTo(-150, -44) });
    expect(campaignRows(here, "ending", at, "en").map((one) => one.name)).toEqual(["Weekend rides"]);
    expect(campaignRows(here, "over", at, "en").map((one) => one.name)).toEqual(["Harvest loaf", "Summer terrace"]);

    const stats = bookStats(here, names, plays, today);
    expect(stats).toMatchObject({
      running: 6,
      toCome: 2,
      endingSoon: 1,
      firstEnds: dayFrom(today, 6),
      toLookAt: 3,
    });
    expect(stats.plays).toBe(rows.reduce((sum, one) => sum + (one.plays ?? 0), 0));
    expect(stats.plays).toBeGreaterThan(150);

    // One campaign in the week: eleven hours a day, and today only the hours that had not started.
    const openDay = booked("Open day");
    expect(campaignLine(openDay, clientWords(openDay, names, "en"), rulesAt(openDay, dune.id).length, "en")).toBe(
      `Bike shops · ${fromTo(0, 60)} · 1 spot · 1 airing plan at this station`,
    );
    expect(stateOf(openDay, today, "en")).toEqual({ word: "Running", tone: "ok", ends: null });
    expect(elsewhereWords(openDay, dune.id, scene.stations, "en")).toBeNull();
    const [rule] = rulesAt(openDay, dune.id);
    if (rule === undefined) throw new Error("the open day has no rule here");
    expect(ruleDetail(rule, 1, breakTypes, "en")).toMatchObject({
      heading: "Airing plan 1 · 11 a day · After the news",
      aWeek: 77,
      breaks: "After the news",
      place: "Any place in the ad break",
      spread: "Once in every hour it names",
      weeks: "Every week",
    });
    const grid = weekGrid(week, openDay.id, monday);
    expect(grid.hours).toEqual([8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18]);
    expect(grid.days.map((day) => day.day)).toEqual(Array.from({ length: 7 }, (_, index) => dayFrom(monday, index)));
    expect(grid.days.slice(1).map((day) => day.plays)).toEqual([11, 11, 11, 11, 11, 11]);
    expect(grid.days[0]?.plays).toBeLessThan(11);
    expect(grid.plays).toBe(row("Open day").plays ?? -1);
    expect(grid.gaveUp).toBe(0);
    // A play knows the break it stands in, as the Breaks page names it: tomorrow at eight, the hour's first.
    expect(grid.days[1]?.cells[0]).toEqual([
      {
        id: expect.any(String),
        day: dayFrom(monday, 1),
        hourKey: "8",
        nr: 1,
        itemId: openDay.spots[0]?.itemId ?? "",
        started: false,
        dropped: [],
      },
    ]);

    // The second bike shop meets the first at noon every day: each of those plays gave up standing apart.
    const service = weekGrid(week, booked("Winter service").id, monday);
    expect(service.hours).toEqual([12, 13]);
    expect([service.plays, service.gaveUp]).toEqual([14, 14]);
    expect(weekWords(service, "en")).toBe("14 plays · 14 gave up a wish to get a place");
    // And plays once more at the weekend, in the other break, until Sunday.
    const rides = weekGrid(week, booked("Weekend rides").id, monday);
    expect(rides.hours).toEqual([10, 11, 14]);
    expect(rides.days.map((day) => day.plays)).toEqual([0, 0, 0, 0, 0, 3, 3]);
    // After the ident is the second break of its hour on a day without a schedule.
    expect(rides.days[5]?.cells.flat().map((play) => [play.hourKey, play.nr])).toEqual([
      ["10", 2],
      ["11", 2],
      ["14", 2],
    ]);

    // A campaign that is still to come: two spots that share its plays, and a week of its own.
    const spring = booked("Spring collection");
    expect(
      spotRows(spring, names, today, "en").map((spot) => [spot.title, spot.code, spot.share, spot.runs, spot.problem]),
    ).toEqual([
      ["New frames", "CP6", 67, null, null],
      ["Two for one", "CP5", 33, `from ${on(35)}`, "No audio"],
    ]);
    expect(campaignNotes(spring, names, "en")).toEqual([
      {
        badge: "No audio",
        said: "Two for one has no audio yet: its plays are planned, and an ad break plays on without it until the audio is there.",
      },
    ]);
    expect(apartWords(spring, "en")).toEqual([
      "No second spot of the same advertiser in an ad break",
      "No spot with the same voice in an ad break",
    ]);
    expect(elsewhereWords(spring, dune.id, scene.stations, "en")).toBe("Also plays at Radio Polder");
    expect(weekGrid(week, spring.id, monday).plays).toBe(0);
    const firstWeek = weekAsked(spring.startsOn, today);
    expect(firstWeek).toBe(spring.startsOn);
    const later = weekGrid(await readBreaksFrom(owner, scene.orgId, dune.id, firstWeek, 7), spring.id, firstWeek);
    expect(later.days.map((day) => day.plays)).toEqual([4, 4, 4, 4, 4, 2, 2]);
    expect([later.plays, later.toCome]).toEqual([24, 24]);

    // Who has no part in the ads is told so by the API itself: the book is not theirs to read.
    const viewer = browser(app).api;
    await signIn(viewer, { email: scene.viewer.email, password: viewerPassword });
    expect((await failure(readAdsBook(viewer, scene.orgId))).status).toBe(403);
  });

  test("the organisation's clients: what each has booked and until when, and who has nothing booked", async () => {
    const [dune] = scene.stations;
    if (!dune) throw new Error("the scene has a station");
    const owner = browser(app, scene.owner).api;
    const today = todayAt(app.now(), dune.timezone);
    const on = (days: number): string => dateWords(dayFrom(today, days), today);

    // Again nothing of its own is asked: the book, and the station's week for the plays.
    const book = await readAdsBook(owner, scene.orgId);
    const week = await readBreaksFrom(owner, scene.orgId, dune.id, mondayOf(today), 7);
    const { breakTypes } = await readProgramme(owner, scene.orgId, dune.id);
    const names = namesOf(book);
    const plays = playCounts(week);
    const clients = clientsOf(book, today);

    // The book holds the client that is put away too: a campaign that is over still says whose it was.
    expect(book.advertisers).toHaveLength(9);
    expect(clientShowCounts(clients, today)).toEqual({ booked: 6, ending: 1, idle: 2, all: 9 });
    const rows = clientRows(clients, "all", { today, names, plays }, "en");
    // On air first, whose booking ends soonest on top; then who was booked before, who never was, who is put away.
    expect(rows.map((row) => [row.name, row.state.word, row.state.ends, row.until])).toEqual([
      ["Tidewater Books", "Running", "Ends in 12 days", on(12)],
      ["Café Luna", "Running", null, on(60)],
      ["Crumb and Crust", "Running", null, on(60)],
      // Its weekend campaign ends on Sunday, but the other one runs on: nobody needs calling.
      ["Spoke and Saddle", "Running", null, on(60)],
      ["Wheelhouse Cycles", "Running", null, on(75)],
      ["Clearview Opticians", "Running", null, on(80)],
      ["Seaside Minigolf", "Nothing booked", null, on(-100)],
      ["Petal and Stem", "Nothing booked", null, null],
      ["Harbour Lights Hotel", "Nothing booked", null, null],
    ]);
    const row = (name: string) => {
      const found = rows.find((one) => one.name === name);
      if (found === undefined) throw new Error(`no client ${name}`);
      return found;
    };
    const client = (name: string) => {
      const found = clients.find((one) => one.one.name === name);
      if (found === undefined) throw new Error(`no client ${name}`);
      return found;
    };
    // It plays at the other station alone: it runs, and has no play here.
    expect(row("Tidewater Books")).toMatchObject({
      sector: "Bookshops",
      contact: { name: "Ilse Maes", reach: "059 55 01 77" },
      lead: { name: "Reading week", over: false },
      more: 0,
      plays: 0,
      toLookAt: 0,
    });
    expect(row("Crumb and Crust")).toMatchObject({
      sector: "Bakeries",
      contact: { name: "Mila Claes", reach: "059 55 01 23" },
      lead: { name: "Fresh every morning", over: false },
      more: 1,
    });
    // Both its campaigns play here this week: a play a day at noon and one, and the weekend's six.
    expect(row("Spoke and Saddle")).toMatchObject({ lead: { name: "Weekend rides" }, more: 1, plays: 20 });
    expect(row("Wheelhouse Cycles")).toMatchObject({ lead: { name: "Open day" }, more: 1, toLookAt: 1 });
    expect(row("Clearview Opticians")).toMatchObject({ sector: null, contact: null, more: 1, toLookAt: 2 });
    expect(row("Seaside Minigolf")).toMatchObject({ lead: { name: "Summer season", over: true }, plays: null });
    expect(row("Petal and Stem")).toMatchObject({
      sector: "Florists",
      contact: { name: "Ada Vos", reach: "ada@petalandstem.test" },
      lead: null,
      plays: null,
    });
    expect(row("Harbour Lights Hotel")).toMatchObject({ archived: true, lead: null });
    // Every play of the week is some client's.
    expect(rows.reduce((sum, one) => sum + (one.plays ?? 0), 0)).toBe(
      [...plays.values()].reduce((sum, count) => sum + count, 0),
    );
    expect(clientRows(clients, "ending", { today, names, plays }, "en").map((one) => one.name)).toEqual([
      "Tidewater Books",
    ]);
    expect(clientRows(clients, "idle", { today, names, plays }, "en").map((one) => one.name)).toEqual([
      "Seaside Minigolf",
      "Petal and Stem",
    ]);
    expect(clientStats(clients, today)).toEqual({
      clients: 8,
      sectors: 5,
      booked: 6,
      onAir: 6,
      endingSoon: 1,
      firstEnds: dayFrom(today, 12),
      idle: 2,
      neverBooked: 1,
      putAway: 1,
    });

    // One client: everything known of them, their campaigns wherever they play, and their spots.
    const bakery = client("Crumb and Crust");
    expect(bakery.one).toMatchObject({
      reference: "C-1001",
      email: "mila@crumbandcrust.test",
      address: "Havenstraat 12\n8400 Duinstad",
      vatNumber: "BE 0000.000.097",
      accountManager: "Jonas",
      notes: "Bakes through the night: call after ten.",
      archived: false,
    });
    expect(clientState(bakery.standing, today, "en")).toEqual({ word: "Running", tone: "ok", ends: null });
    const theirSpots = clientSpotRows(bakery.one.id, book, bakery.standing, "en");
    expect(theirSpots.map((spot) => [spot.used, spot.problem])).toEqual([["In 2 campaigns", null]]);
    expect(clientLine("Bakeries", bakery.standing, theirSpots.length, "en")).toBe(
      "Bakeries · 2 running · 1 over · 1 spot",
    );
    const theirs = campaignRows(
      [...bakery.standing.live, ...bakery.standing.over],
      "all",
      {
        stationId: dune.id,
        today,
        names,
        breakTypes,
        plays,
        stations: scene.stations,
      },
      "en",
    );
    // The campaign of the other station is theirs too, and says where it plays.
    expect(theirs.map((one) => [one.name, one.rules.length, one.elsewhere, one.state.word])).toEqual([
      ["Fresh every morning", 1, null, "Running"],
      ["Polder mornings", 0, "Plays at Radio Polder", "Running"],
      ["Harvest loaf", 1, null, "Cancelled"],
    ]);
    const optician = client("Clearview Opticians");
    expect(
      clientSpotRows(optician.one.id, book, optician.standing, "en").map((spot) => [
        spot.title,
        spot.used,
        spot.problem,
      ]),
    ).toEqual([
      ["New frames", "In 1 campaign", null],
      ["Two for one", "In 2 campaigns", "No audio"],
    ]);
    const minigolf = client("Seaside Minigolf");
    expect(clientLine(null, minigolf.standing, 0, "en")).toBe("1 over · 0 spots");
    expect(clientSpotRows(minigolf.one.id, book, minigolf.standing, "en")).toEqual([]);
  });

  test("a client added with a sector of their own, changed in what differs, put away and brought back, by who sells the ads", async () => {
    const [dune] = scene.stations;
    if (!dune) throw new Error("the scene has a station");
    const owner = browser(app, scene.owner).api;
    const viewer = browser(app).api;
    await signIn(viewer, { email: scene.viewer.email, password: viewerPassword });
    const today = todayAt(app.now(), dune.timezone);
    let book = await readAdsBook(owner, scene.orgId);

    // The form as somebody fills it in: a name, a sector the organisation does not have, and how to reach them.
    const typed = {
      ...blankAdvertiser(),
      name: "  Driftwood Gallery ",
      sector: NEW_SECTOR,
      newSector: " Galleries ",
      contact: "Noor Peeters",
      email: " noor@driftwood.test ",
      address: "Zeedijk 4\n8400 Duinstad",
    };
    expect(advertiserProblems(typed, "en")).toEqual({});
    // A sector by the name of one that exists, in any spelling, is that one: nothing is made twice.
    const bakeries = book.sectors.find((sector) => sector.name === "Bakeries");
    if (!bakeries) throw new Error("the scene has bakeries");
    expect(sectorAsked({ sector: NEW_SECTOR, newSector: "bakeries" }, book.sectors)).toEqual({
      kind: "known",
      id: bakeries.id,
    });
    expect(newSectorHint({ sector: NEW_SECTOR, newSector: "bakeries" }, book.sectors, "en")).toBe(
      '"Bakeries" is a sector already: the advertiser joins it.',
    );
    expect((await failure(makeSector(owner, scene.orgId, "bakeries"))).code).toBe("name_taken");

    // The new sector is made first, then the client, whole.
    const asked = sectorAsked(typed, book.sectors);
    if (asked.kind !== "new") throw new Error("the sector is new");
    const galleries = await makeSector(owner, scene.orgId, asked.name);
    expect(galleries.name).toBe("Galleries");
    const made = await makeAdvertiser(owner, scene.orgId, advertiserBodyOf(typed, galleries.id));
    expect(made).toEqual({
      id: made.id,
      name: "Driftwood Gallery",
      sectorId: galleries.id,
      reference: null,
      contactName: "Noor Peeters",
      email: "noor@driftwood.test",
      phone: null,
      address: "Zeedijk 4\n8400 Duinstad",
      vatNumber: null,
      accountManager: null,
      notes: null,
      archived: false,
    });

    // The book has them, with nothing booked, and the form that opens on them says what was typed.
    book = await readAdsBook(owner, scene.orgId);
    expect(book.sectors.map((sector) => sector.name)).toContain("Galleries");
    let gallery = clientsOf(book, today).find((client) => client.one.id === made.id);
    if (!gallery) throw new Error("the book has the new client");
    expect(clientState(gallery.standing, today, "en").word).toBe("Nothing booked");
    expect(typedAdvertiserOf(gallery.one)).toEqual({
      ...blankAdvertiser(),
      name: "Driftwood Gallery",
      sector: galleries.id,
      contact: "Noor Peeters",
      email: "noor@driftwood.test",
      address: "Zeedijk 4\n8400 Duinstad",
    });
    expect(isAdvertiserChanged(gallery.one, typedAdvertiserOf(gallery.one), book.sectors)).toBe(false);

    // What the API alone can say lands where the form puts it: a name that is taken, a mail address that is none.
    const taken = await failure(
      makeAdvertiser(owner, scene.orgId, advertiserBodyOf({ ...typed, name: "driftwood gallery" }, null)),
    );
    expect([taken.status, nameRefused(taken)]).toEqual([409, "This name is in use already."]);
    const noMail = await failure(changeAdvertiser(owner, scene.orgId, made.id, { email: "noor@driftwood" }));
    expect(noMail.status).toBe(400);
    expect(issueWords(noMail, "email")).not.toBeNull();
    // An empty mail address is sent as none, never as an empty text, which the API refuses.
    expect((await failure(changeAdvertiser(owner, scene.orgId, made.id, { email: "" }))).status).toBe(400);
    const gone = await failure(
      changeAdvertiser(owner, scene.orgId, made.id, { sectorId: "sec_00000000000000000000000000" }),
    );
    expect(gone.status).toBe(400);
    expect(issueWords(gone, "sectorId") ?? issueWords(gone, "")).not.toBeNull();

    // A change sends only what differs.
    const next = {
      ...typedAdvertiserOf(gallery.one),
      name: "Driftwood Galleries",
      email: "",
      phone: "059 55 01 88",
      sector: "",
    };
    const change = advertiserChange(gallery.one, next, null);
    expect(change).toEqual({ name: "Driftwood Galleries", sectorId: null, email: null, phone: "059 55 01 88" });
    if (change === null) throw new Error("something differs");
    const saved = await changeAdvertiser(owner, scene.orgId, made.id, change);
    expect(saved).toMatchObject({
      name: "Driftwood Galleries",
      sectorId: null,
      email: null,
      phone: "059 55 01 88",
      contactName: "Noor Peeters",
      address: "Zeedijk 4\n8400 Duinstad",
    });
    expect(advertiserChange(saved, next, null)).toBeNull();

    // Another sector for a client with something booked says that their campaigns are planned again.
    const bakery = clientsOf(book, today).find((client) => client.one.name === "Crumb and Crust");
    if (!bakery) throw new Error("the scene has a bakery");
    expect(
      advertiserSavingWords(bakery.one, { sector: galleries.id, newSector: "" }, book.sectors, bakery.standing, "en"),
    ).toBe(
      "Another sector plans their 2 campaigns again at every station: which spots share an ad break with theirs follows the sector.",
    );
    expect(
      advertiserSavingWords(saved, { sector: galleries.id, newSector: "" }, book.sectors, gallery.standing, "en"),
    ).toBeNull();

    // Put away and brought back, each after a question that says what becomes of what is booked.
    expect(awayAdvertiserWords(saved, gallery.standing, "en")).toMatchObject({
      question: 'Archive "Driftwood Galleries"?',
      said: "They leave the advertisers with nothing booked and show only under All. What aired for them stays in the reports.",
    });
    expect(awayAdvertiserWords(bakery.one, bakery.standing, "en").said).toBe(
      "Nothing changes on air: their 2 campaigns that run or are to come play on. They stay among the booked advertisers until then, and after that show only under All.",
    );
    expect((await changeAdvertiser(owner, scene.orgId, made.id, { archived: true })).archived).toBe(true);
    book = await readAdsBook(owner, scene.orgId);
    const clients = clientsOf(book, today);
    gallery = clients.find((client) => client.one.id === made.id);
    if (!gallery) throw new Error("a client put away is still in the book");
    // Put away, they are no longer among who has nothing booked; All still lists them.
    expect(clientShowCounts(clients, today)).toEqual({ booked: 6, ending: 1, idle: 2, all: 10 });
    expect(awayAdvertiserWords(gallery.one, gallery.standing, "en").question).toBe('Bring "Driftwood Galleries" back?');
    expect((await changeAdvertiser(owner, scene.orgId, made.id, { archived: false })).archived).toBe(false);
    expect(clientShowCounts(clientsOf(await readAdsBook(owner, scene.orgId), today), today).idle).toBe(3);

    // Who only looks adds and changes nothing, and somebody else's client does not exist.
    expect((await failure(makeSector(viewer, scene.orgId, "Museums"))).status).toBe(403);
    expect((await failure(makeAdvertiser(viewer, scene.orgId, advertiserBodyOf(typed, null)))).status).toBe(403);
    expect((await failure(changeAdvertiser(viewer, scene.orgId, made.id, { archived: true }))).status).toBe(403);
    expect(
      (await failure(changeAdvertiser(owner, scene.orgId, "adv_00000000000000000000000000", { name: "Nobody" })))
        .status,
    ).toBe(404);

    // They stay put away: the lists of who is booked and who is not read as before.
    await changeAdvertiser(owner, scene.orgId, made.id, { archived: true });
  });

  test("a client's spot added from the library, spoken by another voice and taken away, by who sells the ads", async () => {
    const [dune] = scene.stations;
    if (!dune) throw new Error("the scene has a station");
    const owner = browser(app, scene.owner).api;
    const viewer = browser(app).api;
    await signIn(viewer, { email: scene.viewer.email, password: viewerPassword });
    const today = todayAt(app.now(), dune.timezone);
    const second = 1000;
    let book = await readAdsBook(owner, scene.orgId);
    const clients = clientsOf(book, today);
    const florist = clients.find((client) => client.one.name === "Petal and Stem");
    const cafe = clients.find((client) => client.one.name === "Café Luna");
    if (!florist || !cafe) throw new Error("the scene has a florist and a café");
    expect(clientSpotRows(florist.one.id, book, florist.standing, "en")).toEqual([]);

    // The library finds the item as the form's search asks for it, and it is nobody's spot yet.
    const [flowers] = (await readItems(owner, scene.orgId, pickerAsked("Flowers for mum"))).items;
    if (!flowers) throw new Error("the scene has the florist's spot in the library");
    const typed = { item: spotItemOf(flowers), voice: " Ada " };
    expect(spotProblems(typed, florist.one.id, book, "en")).toEqual({});
    expect(movesFromWords(typed, florist.one.id, book, "en")).toBeNull();

    // A song is found too. The form says it cannot be sold, and so does the API to who sends it anyway.
    const [song] = (await readItems(owner, scene.orgId, itemsAsked(askedOf({ kind: "song" })))).items;
    if (!song) throw new Error("the scene has a song");
    expect(spotProblems({ item: spotItemOf(song), voice: "" }, florist.one.id, book, "en").item).toBe(
      "Only a spot or a promo of the library can be an advertiser's spot. This is a song.",
    );
    const notSold = await failure(saveSpot(owner, scene.orgId, song.id, { advertiserId: florist.one.id, voice: null }));
    expect([notSold.status, notSold.code]).toEqual([409, "not_a_spot"]);

    // Added: the spot is theirs, with who speaks it.
    const added = await saveSpot(owner, scene.orgId, flowers.id, {
      advertiserId: florist.one.id,
      voice: voiceOf(typed.voice),
    });
    expect(added).toEqual({
      itemId: flowers.id,
      advertiserId: florist.one.id,
      voice: "Ada",
      title: "Flowers for mum",
      code: "CP8",
      durationMs: 20 * second,
      hasAudio: true,
      archived: false,
    });
    book = await readAdsBook(owner, scene.orgId);
    expect(clientSpotRows(florist.one.id, book, florist.standing, "en")).toEqual([
      {
        itemId: flowers.id,
        title: "Flowers for mum",
        code: "CP8",
        voice: "Ada",
        lengthMs: 20 * second,
        used: "In no campaign",
        inUse: false,
        problem: null,
      },
    ]);
    expect(spotProblems(typed, florist.one.id, book, "en").item).toBe("This is a spot of theirs already.");
    expect(voiceHint(book, "en")).toBe(
      "Who speaks it, spelled as on the other spots (Ada). A campaign can keep spots with one voice out of the same ad break.",
    );

    // Somebody else's spot that no campaign names goes over, and the form says so beforehand.
    expect(movesFromWords(typed, cafe.one.id, book, "en")).toBe(
      "This is a spot of Petal and Stem now, in no campaign. Adding it here takes it away from them.",
    );
    // One that a campaign names stays its client's: the form says so, and the API to who sends it anyway.
    const brunch = book.spots.find((spot) => spot.title === "Brunch at Luna");
    if (!brunch) throw new Error("the scene has the café's spot");
    const theirs = { id: brunch.itemId, title: brunch.title, kind: "spot" as const, code: brunch.code, lengthMs: null };
    expect(spotProblems({ item: theirs, voice: "" }, florist.one.id, book, "en").item).toBe(
      "This is a spot of Café Luna, and a campaign of theirs names it: it stays theirs.",
    );
    const held = await failure(
      saveSpot(owner, scene.orgId, brunch.itemId, { advertiserId: florist.one.id, voice: null }),
    );
    expect([held.status, held.code]).toEqual([409, "in_use"]);
    expect(errorWords(held)).toBe("A campaign of its advertiser plays this spot, so it stays theirs.");

    // Who speaks it is said anew; a form that says what is known sends nothing.
    expect(isVoiceChanged(added, " Ada ")).toBe(false);
    expect(isVoiceChanged(added, "Noor")).toBe(true);
    const spoken = await saveSpot(owner, scene.orgId, flowers.id, {
      advertiserId: florist.one.id,
      voice: voiceOf("Noor"),
    });
    expect(spoken.voice).toBe("Noor");
    const unspoken = await saveSpot(owner, scene.orgId, flowers.id, {
      advertiserId: florist.one.id,
      voice: voiceOf("  "),
    });
    expect(unspoken.voice).toBeNull();

    // Taken away only while no campaign names it: the screen offers it for no other spot.
    expect(canTakeAway(flowers.id, book)).toBe(true);
    expect(canTakeAway(brunch.itemId, book)).toBe(false);
    const kept = await failure(dropSpot(owner, scene.orgId, brunch.itemId));
    expect([kept.status, kept.code]).toEqual([409, "in_use"]);
    expect(takeAwayWords(added, florist.one, "en").question).toBe('Take "Flowers for mum" away from Petal and Stem?');

    // Who only looks changes nothing.
    expect(
      (await failure(saveSpot(viewer, scene.orgId, flowers.id, { advertiserId: florist.one.id, voice: null }))).status,
    ).toBe(403);
    expect((await failure(dropSpot(viewer, scene.orgId, flowers.id))).status).toBe(403);

    // Taken away, it is nobody's spot again and stays in the library.
    await dropSpot(owner, scene.orgId, flowers.id);
    book = await readAdsBook(owner, scene.orgId);
    expect(book.spots.some((spot) => spot.itemId === flowers.id)).toBe(false);
    expect((await readItems(owner, scene.orgId, pickerAsked("Flowers for mum"))).total).toBe(1);
    expect((await failure(dropSpot(owner, scene.orgId, flowers.id))).status).toBe(404);
  });

  test("a campaign booked for a client, changed, cancelled, started again and removed, by who sells the ads", async () => {
    const [dune, polder] = scene.stations;
    if (!dune || !polder) throw new Error("the scene has two stations");
    const owner = browser(app, scene.owner).api;
    const viewer = browser(app).api;
    await signIn(viewer, { email: scene.viewer.email, password: viewerPassword });
    const home = await readOrg(owner, scene.orgId);
    const today = todayAt(app.now(), dune.timezone);
    let book = await readAdsBook(owner, scene.orgId);
    const optician = book.advertisers.find((one) => one.name === "Clearview Opticians");
    const frames = book.spots.find((spot) => spot.title === "New frames")?.itemId;
    const two = book.spots.find((spot) => spot.title === "Two for one")?.itemId;
    const brunch = book.spots.find((spot) => spot.title === "Brunch at Luna")?.itemId;
    if (!optician || !frames || !two || !brunch)
      throw new Error("the scene has an optician with two spots, and a café");

    // The form opens for a client with their spots to choose from. A client that is put away is not booked for.
    const clients = clientChoices(book).map((one) => one.name);
    expect(clients).toContain("Clearview Opticians");
    expect(clients).not.toContain("Harbour Lights Hotel");
    const blank = blankCampaign(optician.id, book);
    expect(blank.spots.map((spot) => [spot.title, spot.plays, spot.share])).toEqual([
      ["New frames", false, "1"],
      ["Two for one", false, "1"],
    ]);
    expect(spotsSaid(blank, "en")).toBe("No spot is chosen: the campaign plays nothing until it has one.");
    expect(campaignProblems(blank, "en")).toEqual({
      name: "Give the campaign a name.",
      from: "Choose its first day on air.",
      to: "Choose its last day on air.",
    });

    // Booked: six weeks from now, with both spots, the first twice as often as the second.
    const from = dayFrom(today, 40);
    const to = dayFrom(today, 70);
    const typed = withSpot(
      withSpot({ ...blank, name: " Summer sale ", reference: "SO-3001", from, to }, frames, {
        plays: true,
        share: "2",
      }),
      two,
      { plays: true, from: dayFrom(today, 50) },
    );
    expect(campaignProblems(typed, "en")).toEqual({});
    expect(runSaid(typed, today, "en")).toBe("31 days on air.");
    expect([...sharesOf(typed)]).toEqual([
      [frames, 67],
      [two, 33],
    ]);
    const booked = await bookCampaign(owner, scene.orgId, campaignBodyOf(typed, [], false));
    expect([booked.name, booked.reference, booked.startsOn, booked.endsOn, booked.status]).toEqual([
      "Summer sale",
      "SO-3001",
      from,
      to,
      "planned",
    ]);
    expect(booked.advertiserId).toBe(optician.id);
    expect(booked.separation).toEqual({ advertiser: true, sector: true, voice: false });
    expect(booked.notes).toBeNull();
    expect(booked.spots.toSorted((a, b) => b.share - a.share)).toEqual([
      { itemId: frames, share: 2, startsOn: null, endsOn: null },
      { itemId: two, share: 1, startsOn: dayFrom(today, 50), endsOn: null },
    ]);
    // It asks nothing of a station yet, so nothing was planned, and every station lists it.
    expect(booked.rules).toEqual([]);
    expect(booked.planning).toEqual([]);
    expect(planningWords(booked.planning, home.stations, "en")).toEqual([]);
    book = await readAdsBook(owner, scene.orgId);
    for (const station of [dune, polder]) {
      expect(campaignsAt(book.campaigns, station.id).some((one) => one.id === booked.id)).toBe(true);
    }
    expect(stateOf(booked, today, "en").word).toBe(`Starts ${dateWords(from, today)}`);

    // A form that says what the campaign says sends nothing; a change is sent whole.
    const opened = typedCampaignOf(booked, book);
    expect(isCampaignChanged(booked, opened)).toBe(false);
    const other = {
      ...withSpot(opened, two, { plays: false }),
      notes: " Starts with the summer window. ",
      apart: { ...opened.apart, voice: true },
    };
    expect(isCampaignChanged(booked, other)).toBe(true);
    expect(spotsSaid(other, "en")).toBe("One spot takes all of the campaign's plays.");
    const saved = await saveCampaign(owner, scene.orgId, booked.id, campaignBodyOf(other, booked.rules, false));
    expect(saved.spots).toEqual([{ itemId: frames, share: 2, startsOn: null, endsOn: null }]);
    expect([saved.name, saved.notes]).toEqual(["Summer sale", "Starts with the summer window."]);
    expect(saved.separation).toEqual({ advertiser: true, sector: true, voice: true });
    expect(saved.planning).toEqual([]);

    // Another client's spot is not taken: the API says so of the spots, and the form has words for it.
    const notTheirs = await failure(
      saveCampaign(owner, scene.orgId, booked.id, {
        ...bodyOfCampaign(saved, false),
        spots: [{ itemId: brunch, share: 1, startsOn: null, endsOn: null }],
      }),
    );
    expect([notTheirs.status, notTheirs.code]).toEqual([400, "invalid_request"]);
    expect(issueWords(notTheirs, "spots")).not.toBeNull();
    // Days out of order are the form's to say; the API refuses who sends them anyway.
    expect(campaignProblems({ ...other, to: dayFrom(from, -1) }, "en").to).toBe("The last day lies before the first.");
    const backwards = await failure(
      saveCampaign(owner, scene.orgId, booked.id, { ...bodyOfCampaign(saved, false), endsOn: dayFrom(from, -1) }),
    );
    expect(backwards.status).toBe(400);

    // Cancelled, it plays nothing and says so; started again, it is to come as before.
    expect(cancelWords(saved, today, "en").question).toBe('Cancel "Summer sale"?');
    const cancelled = await saveCampaign(owner, scene.orgId, booked.id, bodyOfCampaign(saved, true));
    expect(cancelled.status).toBe("cancelled");
    expect(cancelled.cancelledAt).not.toBeNull();
    expect(stateOf(cancelled, today, "en").word).toBe("Cancelled");
    expect(cancelWords(cancelled, today, "en")).toMatchObject({
      question: 'Start "Summer sale" again?',
      said: "It counts as booked again. It has no airing plan yet, so nothing is planned.",
    });
    expect(canRemove(cancelled, today)).toBe(true);
    const again = await saveCampaign(owner, scene.orgId, booked.id, bodyOfCampaign(cancelled, false));
    expect([again.status, again.cancelledAt]).toEqual(["planned", null]);
    expect(again.spots).toEqual(saved.spots);

    // A campaign with rules is planned again by a save, and the reply says what stands where.
    const spring = book.campaigns.find((one) => one.name === "Spring collection");
    if (!spring) throw new Error("the scene has the optician's spring campaign");
    expect(changeRefused(spring, home)).toBeNull();
    const first = await saveCampaign(owner, scene.orgId, spring.id, bodyOfCampaign(spring, false));
    expect(first.planning.map((at) => at.stationId).toSorted()).toEqual([dune.id, polder.id].toSorted());
    // The first station has breaks in its hours. The second has no clock yet, so no break at all.
    const said = planningWords(first.planning, home.stations, "en");
    const atDune = said.find((line) => line.said.startsWith("Radio Dune"));
    const atPolder = said.find((line) => line.said.startsWith("Radio Polder"));
    expect(atDune?.said).toMatch(/^Radio Dune: \d+ plays stand in the ad breaks from today on\.$/u);
    expect(atDune?.short).toBe(false);
    expect(atPolder).toEqual({
      said: "Radio Polder: nothing of it stands in the ad breaks from today on. 120 plays found no place, because the station has no ad break in the hours it asks for.",
      short: true,
    });
    // Its rules stay the rules they were: a rule sent with its id is that rule.
    expect(first.rules.map((rule) => rule.id).toSorted()).toEqual(spring.rules.map((rule) => rule.id).toSorted());
    // Cancelled, nothing of it stands anywhere; started again, it stands where it stood.
    const stopped = await saveCampaign(owner, scene.orgId, spring.id, bodyOfCampaign(first, true));
    expect(stopped.planning.map((at) => [at.planned, at.unplacedPlays])).toEqual([
      [0, 0],
      [0, 0],
    ]);
    const back = await saveCampaign(owner, scene.orgId, spring.id, bodyOfCampaign(stopped, false));
    const plays = (planning: typeof back.planning) =>
      planning.map((at) => `${at.stationId} ${at.planned} ${at.unplacedPlays}`).toSorted((a, b) => a.localeCompare(b));
    expect(plays(back.planning)).toEqual(plays(first.planning));

    // A campaign that has started is not offered for removal: it is cancelled, and stays for the reports.
    const running = book.campaigns.find((one) => one.name === "Open day");
    if (!running) throw new Error("the scene has a campaign on air");
    expect(canRemove(running, today)).toBe(false);

    // Who only looks changes nothing.
    expect((await failure(bookCampaign(viewer, scene.orgId, campaignBodyOf(typed, [], false)))).status).toBe(403);
    expect((await failure(saveCampaign(viewer, scene.orgId, booked.id, bodyOfCampaign(again, true)))).status).toBe(403);
    expect((await failure(removeCampaign(viewer, scene.orgId, booked.id))).status).toBe(403);

    // Removed, it is gone: it had not started, so nothing of it aired.
    expect(canRemove(again, today)).toBe(true);
    await removeCampaign(owner, scene.orgId, booked.id);
    book = await readAdsBook(owner, scene.orgId);
    expect(book.campaigns.some((one) => one.id === booked.id)).toBe(false);
    expect((await failure(removeCampaign(owner, scene.orgId, booked.id))).status).toBe(404);
  });

  test("what a campaign asks of a station: a rule added, changed and taken away, by who plans the ads", async () => {
    const [dune, polder] = scene.stations;
    if (!dune || !polder) throw new Error("the scene has two stations");
    const owner = browser(app, scene.owner).api;
    const viewer = browser(app).api;
    await signIn(viewer, { email: scene.viewer.email, password: viewerPassword });
    const home = await readOrg(owner, scene.orgId);
    const today = todayAt(app.now(), dune.timezone);
    const book = await readAdsBook(owner, scene.orgId);
    const optician = book.advertisers.find((one) => one.name === "Clearview Opticians");
    const frames = book.spots.find((spot) => spot.title === "New frames")?.itemId;
    if (!optician || !frames) throw new Error("the scene has an optician with a spot");
    const sound = await readProgramme(owner, scene.orgId, dune.id);
    const news = Object.entries(sound.breakTypes).find(([, type]) => type.name === "After the news")?.[0];
    if (news === undefined) throw new Error("the first station has a break after the news");

    // A campaign of one week, six weeks from now, with a spot and nothing asked of a station yet.
    const from = dayFrom(today, 40);
    const to = dayFrom(today, 46);
    const booked = await bookCampaign(
      owner,
      scene.orgId,
      campaignBodyOf(
        withSpot({ ...blankCampaign(optician.id, book), name: "Autumn eyes", from, to }, frames, { plays: true }),
        [],
        false,
      ),
    );
    expect(rulesAt(booked, dune.id)).toEqual([]);
    // A rule is planning the station's ads: its owner may, at both stations.
    for (const station of home.stations) expect(addRefused(home, station)).toBeNull();

    // The form offers the break types Tinbox plans there, and knows where the week's clocks have a break.
    const offered = breakChoices(sound, [], "en");
    expect(offered.map((type) => type.name)).toEqual(expect.arrayContaining(["After the ident", "After the news"]));
    expect(offered.every((type) => type.note === null)).toBe(true);
    const has = breakHours(sound, []);
    // Monday at noon plays the day clock; Saturday at three in the night plays music only.
    expect([has[12], has[5 * 24 + 3]]).toEqual([true, false]);

    // A new rule says nothing yet. Once in every hour it names, at noon every day, is seven plays a week.
    const blank = blankRule();
    expect(ruleProblems(blank, "en")).toEqual({
      plays: "Say how often it plays: no day has a play yet.",
      hours: "Name the hours it may play in.",
    });
    const noon = { ...withHour(blank, 0, 12), spread: "every_hour" };
    expect(ruleProblems(noon, "en")).toEqual({});
    expect(aWeekSaid(noon, "en")).toBe("Once in every hour it names: 7 plays a week.");
    expect(noBreakSaid(noon, has, "en")).toBeNull();
    expect(noBreakSaid(withHour(noon, 0, 3), has, "en")).toBe(
      "As the week's clocks stand, 2 hours it names have no ad break it may play in: Sat 03, Sun 03.",
    );
    const added = await saveCampaign(owner, scene.orgId, booked.id, withRule(booked, ruleBodyOf(noon, dune.id)));
    const [rule] = added.rules;
    if (!rule || added.rules.length !== 1) throw new Error("the campaign has its first rule");
    expect(rule).toEqual({
      id: rule.id,
      stationId: dune.id,
      playsPerDay: [0, 0, 0, 0, 0, 0, 0],
      hours: everyDayAt([12]),
      breakTypeIds: null,
      position: "any",
      spread: "every_hour",
      weeks: { kind: "all" },
    });
    expect(ruleDetail(rule, 1, sound.breakTypes, "en").heading).toBe("Airing plan 1 · 1 a day · Any ad break");
    // The answer says what planning did at the station: each of the week's seven plays stands or found no place.
    expect(added.planning.map((at) => at.stationId)).toEqual([dune.id]);
    expect(added.planning.map((at) => at.planned + at.unplacedPlays)).toEqual([7]);
    expect(planningWords(added.planning, home.stations, "en")[0]?.said).toMatch(/^Radio Dune: /u);

    // The form opens on the rule as it is saved; one that says what the rule says sends nothing.
    const opened = typedRuleOf(rule);
    expect(opened.sameHours).toBe(true);
    expect(isRuleChanged(rule, opened)).toBe(false);

    // Changed: twice on weekdays in three hours of the day, first in a break after the news, every other week.
    const other = withHour(
      withHour(
        withBreakType(
          {
            ...opened,
            spread: "even",
            plays: ["2", "2", "2", "2", "2", "", ""],
            place: "first",
            weeks: "cycle",
            cycleLength: "2",
            cycleWeek: "1",
          },
          news,
          true,
        ),
        0,
        8,
      ),
      0,
      17,
    );
    expect(ruleProblems(other, "en")).toEqual({});
    expect(aWeekSaid(other, "en")).toBe("10 plays a week.");
    expect(isRuleChanged(rule, other)).toBe(true);
    const changed = await saveCampaign(
      owner,
      scene.orgId,
      booked.id,
      withRule(added, ruleBodyOf(other, dune.id, rule.id)),
    );
    // It stays the rule it was: a rule sent with its id is that rule.
    expect(changed.rules).toEqual([
      {
        id: rule.id,
        stationId: dune.id,
        playsPerDay: [2, 2, 2, 2, 2, 0, 0],
        hours: everyDayAt([8, 12, 17]),
        breakTypeIds: [news],
        position: "first",
        spread: "even",
        weeks: { kind: "cycle", length: 2, week: 1 },
      },
    ]);
    expect(ruleDetail(changed.rules[0] ?? rule, 1, sound.breakTypes, "en")).toMatchObject({
      heading: "Airing plan 1 · 2 on weekdays · After the news",
      place: "First in the ad break",
      weeks: "Week 1 of every 2, counted from the campaign's first week",
    });

    // A second rule, at the station without a clock: its plays find no break, as the form would have said.
    const nothing = await readProgramme(owner, scene.orgId, polder.id);
    expect(breakChoices(nothing, [], "en")).toEqual([]);
    expect(noBreakSaid(noon, breakHours(nothing, []), "en")).toBe(
      "As the week's clocks stand, none of the hours it names has an ad break it may play in: its plays would find no place.",
    );
    const second = await saveCampaign(owner, scene.orgId, booked.id, withRule(changed, ruleBodyOf(noon, polder.id)));
    expect(second.rules.map((one) => one.stationId).toSorted((a, b) => a.localeCompare(b))).toEqual(
      [dune.id, polder.id].toSorted((a, b) => a.localeCompare(b)),
    );
    expect(
      planningWords(second.planning, home.stations, "en").find((line) => line.said.startsWith("Radio Polder")),
    ).toEqual({
      said: "Radio Polder: nothing of it stands in the ad breaks from today on. 7 plays found no place, because the station has no ad break in the hours it asks for.",
      short: true,
    });
    expect(elsewhereWords(second, dune.id, home.stations, "en")).toBe("Also plays at Radio Polder");

    // Taken away, the rule is gone and the station it left is planned too: nothing of it stands there.
    const there = second.rules.find((one) => one.stationId === polder.id);
    if (!there) throw new Error("the campaign has a rule at the second station");
    const without = await saveCampaign(owner, scene.orgId, booked.id, withoutRule(second, there.id));
    expect(without.rules.map((one) => one.id)).toEqual([rule.id]);
    expect(without.planning.find((at) => at.stationId === polder.id)).toMatchObject({ planned: 0, unplacedPlays: 0 });

    // A form that was open on the rule that went: the API says so of the rules, and the form has words for it.
    const gone = await failure(
      saveCampaign(owner, scene.orgId, booked.id, withRule(without, ruleBodyOf(noon, polder.id, there.id))),
    );
    expect([gone.status, gone.code]).toEqual([400, "invalid_request"]);
    expect(issueWords(gone, "rules")).not.toBeNull();
    // What the form refuses, the API refuses of who sends it anyway: a week outside its cycle.
    expect(ruleProblems({ ...other, cycleWeek: "3" }, "en")).toEqual({
      cycle: "The week that plays is one of the cycle's: 1 to 2.",
    });
    const outside = await failure(
      saveCampaign(
        owner,
        scene.orgId,
        booked.id,
        withRule(without, { ...ruleBodyOf(other, dune.id, rule.id), weeks: { kind: "cycle", length: 2, week: 3 } }),
      ),
    );
    expect(outside.status).toBe(400);

    // Who only looks changes nothing.
    expect((await failure(saveCampaign(viewer, scene.orgId, booked.id, withoutRule(without, rule.id)))).status).toBe(
      403,
    );

    // The campaign has not started: removed, it leaves the breaks as they were.
    await removeCampaign(owner, scene.orgId, booked.id);
    expect((await readAdsBook(owner, scene.orgId)).campaigns.some((one) => one.id === booked.id)).toBe(false);
  });

  test("spots in a break by hand: one added, moved and taken out, a campaign's play locked and let go, by who plans the ads", async () => {
    const [dune, polder] = scene.stations;
    if (!dune || !polder) throw new Error("the scene has two stations");
    const owner = browser(app, scene.owner).api;
    const viewer = browser(app).api;
    await signIn(viewer, { email: scene.viewer.email, password: viewerPassword });
    const zone = dune.timezone;
    // The Wednesday of the story: no schedule yet, two breaks in every hour.
    const day = dayFrom(todayAt(app.now(), zone), 2);
    const book = await readAdsBook(owner, scene.orgId);
    const read = async () => {
      const view = await readBreaks(owner, scene.orgId, dune.id, day);
      const columns = breakColumns(view, "en");
      const rows = breakRows(view, columns, "en");
      const at = (hour: number, column: number) => {
        const found = rows[hour]?.cells[column];
        if (found === undefined || found === null) throw new Error(`hour ${hour} has no break ${column}`);
        return found;
      };
      return { view, columns, rows, at };
    };
    const before = await read();
    const figures = dayStats(before.view, true);
    const six = before.at(6, 0).of;
    const evening = before.at(19, 0).of;
    expect([six.spots, evening.spots, isOpen(six), hasPlace(six)]).toEqual([[], [], true, true]);

    const find = async (title: string) => {
      const [found] = (await readItems(owner, scene.orgId, pickerAsked(title))).items;
      if (!found) throw new Error(`the scene has "${title}" in the library`);
      return found;
    };
    const pocket = await find("Radio Dune in your pocket");
    const spring = await find("Bakery spring");
    const [song] = (await readItems(owner, scene.orgId, itemsAsked(askedOf({ kind: "song" })))).items;
    if (!song) throw new Error("the scene has a song");

    // A song is found by the search too: the form says it does not go in a break, and so does the API.
    const wrong = { ...blankPlacement(), item: placedItemOf(song) };
    expect(placementProblem(wrong, six, "en")).toBe(
      "Only a spot or a promo of the library goes in an ad break. This is a song.",
    );
    const body = newPlacementOf(wrong, six);
    if (body === null) throw new Error("a chosen item makes a body");
    const refused = await failure(placeSpot(owner, scene.orgId, dune.id, body));
    expect([refused.status, refused.code]).toEqual([409, "not_a_spot"]);

    // The station's own promo is nobody's campaign: it goes in the empty break, and is locked there.
    expect(campaignsFor(pocket.id, day, dune.id, book)).toEqual([]);
    const own = withItem(blankPlacement(), placedItemOf(pocket), []);
    expect(placementProblem(own, six, "en")).toBeNull();
    const ownBody = newPlacementOf(own, six);
    if (ownBody === null) throw new Error("a chosen item makes a body");
    const promo = await placeSpot(owner, scene.orgId, dune.id, ownBody);
    expect(promo).toMatchObject({
      hourStartsAt: six.hourStartsAt,
      origin: "manual",
      locked: true,
      position: 0,
      campaignId: null,
      ruleId: null,
    });

    // A client's spot may play for the campaign that plays it there that day: the form chooses it when it is the only one.
    const fits = campaignsFor(spring.id, day, dune.id, book);
    expect(fits.map((choice) => choice.label)).toEqual(["Fresh every morning · Crumb and Crust"]);
    // At the second station the same spot plays for another campaign of theirs.
    expect(campaignsFor(spring.id, day, polder.id, book).map((choice) => choice.label)).toEqual([
      "Polder mornings · Crumb and Crust",
    ]);
    let now = await read();
    const names = (hour: number, column: number): string[] => now.at(hour, column).names;
    expect(placeChoices(names(6, 0), "en")).toEqual([
      { value: "0", label: "First, before Radio Dune in your pocket" },
      { value: LAST, label: "Last, after Radio Dune in your pocket" },
    ]);
    const paid = { ...withItem(blankPlacement(), placedItemOf(spring), fits), place: "0" };
    expect(paid.campaign).toBe(fits[0]?.value ?? "");
    const paidBody = newPlacementOf(paid, now.at(6, 0).of);
    if (paidBody === null) throw new Error("a chosen item makes a body");
    const extra = await placeSpot(owner, scene.orgId, dune.id, paidBody);
    expect(extra).toMatchObject({ origin: "manual", position: 0, campaignId: paid.campaign, ruleId: null });
    now = await read();
    // The spot put first stands first, and the one that stood there after it.
    expect(names(6, 0)).toEqual(["Crumb and Crust", "Radio Dune in your pocket"]);
    expect(
      spotLines(now.at(6, 0).of, now.view, zone, "en").map((line) => [
        line.campaign,
        line.checks.map((check) => check.word),
      ]),
    ).toEqual([
      ["Fresh every morning", ["Placed by hand", "Locked"]],
      [null, ["Placed by hand", "Locked"]],
    ]);
    // The campaign's own plays stay as they were planned: this one came on top.
    expect(names(7, 0)).toEqual(["Crumb and Crust"]);
    expect(dayStats(now.view, true).spots).toBe(figures.spots + 2);

    // A spot placed by hand is moved and taken out, and has no lock of its own.
    const here = now.at(6, 0).of;
    expect(spotActs(promo, here, now.view)).toEqual({ move: true, lock: null, out: true });
    // Moved to the first place of its break, only its place is sent.
    const up = moveOf({ to: breakKeyOf(here), place: "0" }, promo, here, here);
    expect(up).toEqual({ position: 0 });
    if (up === null) throw new Error("another place is a move");
    expect(await changePlacement(owner, scene.orgId, dune.id, promo.id, up)).toMatchObject({
      position: 0,
      locked: true,
    });
    now = await read();
    expect(names(6, 0)).toEqual(["Radio Dune in your pocket", "Crumb and Crust"]);

    // Moved to another break of the day, it goes last there, and the page can follow it.
    const targets = moveTargets(now.at(6, 0).of, now.view, now.columns, zone, "en");
    const labelOf = (of: Parameters<typeof breakKeyOf>[0]) =>
      targets.find((target) => target.value === breakKeyOf(of))?.label;
    expect(labelOf(six)).toBe("06:00 · After the news · where it stands");
    expect(labelOf(evening)).toBe("19:00 · After the news · 0 of 3 spots");
    const there = { to: breakKeyOf(evening), place: LAST };
    expect(moveProblem(there, promo, now.at(6, 0).of, targets, "en")).toBeNull();
    const across = moveOf(there, promo, now.at(6, 0).of, evening);
    if (across === null) throw new Error("another break is a move");
    expect(await changePlacement(owner, scene.orgId, dune.id, promo.id, across)).toMatchObject({
      hourStartsAt: evening.hourStartsAt,
      position: 0,
      standsFor: null,
    });
    now = await read();
    expect([names(6, 0), names(19, 0)]).toEqual([["Crumb and Crust"], ["Radio Dune in your pocket"]]);
    expect(addressOf(evening, now.rows)).toEqual({ hour: "19", nr: 1 });

    // A campaign's own play is locked where it stands and let go again; it comes out only through its campaign.
    const seven = now.at(7, 0).of;
    const [planned] = seven.spots;
    if (!planned) throw new Error("the bakery plays at seven");
    expect(spotActs(planned, seven, now.view)).toEqual({ move: true, lock: "lock", out: false });
    const locked = await changePlacement(owner, scene.orgId, dune.id, planned.id, { locked: true });
    if (locked === null) throw new Error("a locked play stays");
    expect(locked).toMatchObject({ locked: true, hourStartsAt: seven.hourStartsAt, standsFor: null });
    expect(spotActs(locked, seven, now.view).lock).toBe("unlock");
    expect(unlockAsked(locked, "Crumb and Crust", zone, "en")).toBeNull();
    expect(await changePlacement(owner, scene.orgId, dune.id, planned.id, { locked: false })).toMatchObject({
      id: planned.id,
      locked: false,
    });
    const kept = await failure(takeOutPlacement(owner, scene.orgId, dune.id, planned.id));
    expect([kept.status, kept.code]).toEqual([409, "planned_by_campaign"]);

    // Moved to another hour it still is the play of the hour it was planned in: seven gets no other.
    expect(moveSaying(planned, evening, zone, "en")).toBe(
      "It stays where you put it when the ads are planned again, and still counts as its campaign's play of 07:00: that hour gets no other in its place.",
    );
    const late = moveOf({ to: breakKeyOf(evening), place: "0" }, planned, seven, now.at(19, 0).of);
    if (late === null) throw new Error("another break is a move");
    const moved = await changePlacement(owner, scene.orgId, dune.id, planned.id, late);
    if (moved === null) throw new Error("a moved play stays");
    expect(moved).toMatchObject({
      hourStartsAt: evening.hourStartsAt,
      position: 0,
      locked: true,
      standsFor: seven.hourStartsAt,
    });
    now = await read();
    expect([names(7, 0), names(19, 0)]).toEqual([[], ["Crumb and Crust", "Radio Dune in your pocket"]]);
    expect(spotLines(now.at(19, 0).of, now.view, zone, "en")[0]?.checks.map((check) => check.word)).toEqual([
      "Locked",
      "Moved from 07:00",
    ]);
    // Letting it go is asked first, because the planner then puts it back.
    expect(unlockAsked(moved, "Crumb and Crust", zone, "en")).toMatchObject({
      question: "Unlock Crumb and Crust?",
      said: "This play was moved here from 07:00. Unlocked, it is the planner's again, which puts it back in the hour its campaign asks for.",
    });
    expect(await changePlacement(owner, scene.orgId, dune.id, planned.id, { locked: false })).toBeNull();
    now = await read();
    expect([names(7, 0), names(19, 0)]).toEqual([["Crumb and Crust"], ["Radio Dune in your pocket"]]);

    // Who only looks places nothing and takes nothing out.
    expect((await failure(placeSpot(viewer, scene.orgId, dune.id, ownBody))).status).toBe(403);
    expect((await failure(takeOutPlacement(viewer, scene.orgId, dune.id, promo.id))).status).toBe(403);

    // Taken out, the two spots leave the day as it was.
    await takeOutPlacement(owner, scene.orgId, dune.id, promo.id);
    await takeOutPlacement(owner, scene.orgId, dune.id, extra.id);
    expect((await failure(takeOutPlacement(owner, scene.orgId, dune.id, extra.id))).status).toBe(404);
    now = await read();
    expect([names(6, 0), names(19, 0)]).toEqual([[], []]);
    expect(dayStats(now.view, true)).toEqual(figures);
  });

  test("how a station's ad breaks are set up: what a break may hold, where the breaks lie and who fills them", async () => {
    const [dune, polder] = scene.stations;
    if (!dune || !polder) throw new Error("the scene has two stations");
    // Two break types more: one another planner fills, one that is put away. Neither is in a clock.
    await addBreakSetup(app, scene);
    const owner = browser(app, scene.owner).api;
    const viewer = browser(app).api;
    await signIn(viewer, { email: scene.viewer.email, password: viewerPassword });

    // Nothing of its own is asked: the station's programme, and the book for who may read it.
    const told = await readProgramme(owner, scene.orgId, dune.id);
    const book = await readAdsBook(owner, scene.orgId);
    const rows = typeRows(told, book.campaigns, dune.id, "en");
    // Weekdays play the day's clock around the clock, the weekend from seven to seven. Three
    // campaigns name each of the two breaks, and one takes any break Tinbox plans.
    expect(
      rows.map((row) => [row.name, row.mostSpots, row.mostTime, row.usual, row.perDay, row.aWeek, row.campaigns]),
    ).toEqual([
      ["After the ident", "4", "2:00", "1:00", "12 to 24", 144, 4],
      ["After the news", "3", "1:30", "1:03", "12 to 24", 144, 4],
      ["Network", null, null, "1:03", "None", 0, 0],
      ["Late night", "2", null, "2:00", "None", 0, 0],
    ]);
    expect(rows.map((row) => [row.detail, row.opens, row.closes, row.places, row.checks])).toEqual([
      [null, null, null, ["Any", "First", "Second", "Last"], []],
      [null, { title: "Ads open", length: "0:03", problem: null }, null, ["Any", "First", "Second", "Last"], []],
      [
        "Filled by Network ads",
        null,
        // Its length is its cue points', and nobody sent the audio: the break plays without it.
        { title: "Ads close", length: "0:03", problem: "No audio" },
        ["Any", "First", "Second", "Last"],
        [{ word: "In no clock", tone: "warning" }],
      ],
      [null, null, null, ["Any", "First", "Last"], [{ word: "Archived", tone: "neutral" }]],
    ]);
    expect(setupStats(told, "en")).toEqual({
      types: 3,
      putAway: 1,
      perDay: "24 to 48",
      aWeek: 288,
      clocksWith: 1,
      clocks: 2,
    });
    expect(setupNotes(told, book.campaigns, dune.id, "en")).toEqual([
      "No clock has the break type “Network”, so nothing plays in it.",
      "“Ads close” closes the break type “Network” but will not play: no audio is stored for it.",
    ]);

    // The clock that is put away and plays in no day is not listed; the night has no break.
    const { withBreaks, without } = clockSetups(told, "en");
    expect(without).toEqual(["Night"]);
    expect(withBreaks.map((clock) => [clock.name, clock.words, clock.plays])).toEqual([
      ["Daytime", "2 ad breaks an hour", "144 hours a week"],
    ]);
    expect(
      withBreaks[0]?.breaks.map((one) => [
        one.name,
        one.offsetMs === null ? null : pastTheHour(one.offsetMs),
        one.when,
      ]),
    ).toEqual([
      ["After the news", "03:10", "After “News”"],
      ["After the ident", "30:05", "After “Station ident”"],
    ]);
    expect(sourceRows(told, "en").map((source) => [source.name, source.how, source.fills])).toEqual([
      ["Tinbox planner", "Places the campaigns by their airing plans", "Fills After the ident and After the news"],
      ["Network ads", "Another planner: its file of the day, as OnAir Spots writes it", "Fills Network"],
    ]);

    // Who sees the station reads the same set-up. The book is not theirs, so no campaign is counted.
    const seen = await readProgramme(viewer, scene.orgId, dune.id);
    expect(seen.breakTypes).toEqual(told.breakTypes);
    expect(seen.adSources).toEqual(told.adSources);
    expect((await failure(readAdsBook(viewer, scene.orgId))).status).toBe(403);
    expect(typeRows(seen, null, dune.id, "en").map((row) => row.campaigns)).toEqual([null, null, null, null]);

    // A station that has named no break type has nothing to show but Tinbox's own planner.
    const none = await readProgramme(owner, scene.orgId, polder.id);
    expect(typeRows(none, book.campaigns, polder.id, "en")).toEqual([]);
    expect(setupNotes(none, book.campaigns, polder.id, "en")).toEqual([]);
    expect(sourceRows(none, "en").map((source) => [source.name, source.fills])).toEqual([
      ["Tinbox planner", "Fills no break type"],
    ]);
  });

  test("a break type made, changed, put away and brought back by who programmes the station", async () => {
    const [dune, polder] = scene.stations;
    if (!dune || !polder) throw new Error("the scene has two stations");
    const owner = browser(app, scene.owner).api;
    const viewer = browser(app).api;
    await signIn(viewer, { email: scene.viewer.email, password: viewerPassword });
    const at = [owner, scene.orgId, polder.id] as const;

    // The tune is an item of the library, found as the form's picker finds it.
    const found = await readItems(owner, scene.orgId, pickerAsked("Ads open"));
    const [open] = found.items;
    if (!open) throw new Error("the scene has an opening tune");
    const tune = tuneOf(open);
    expect([tune.title, tune.kind, tune.lengthMs]).toEqual(["Ads open", "jingle", 3000]);

    // A new break type is sent whole, as the form reads it.
    const typed = withPosition(
      { ...blankBreakType(), name: " Top of the hour ", usual: "1:30", mostSpots: "5", mostTime: "2:00", opens: tune },
      "second",
      false,
    );
    expect(breakTypeProblems(typed, "en")).toEqual({});
    const body = newBreakTypeOf(typed);
    if (body === null) throw new Error("the form can be read");
    const made = await makeBreakType(...at, body);
    expect(made).toMatchObject({
      name: "Top of the hour",
      expectedMs: 90_000,
      maxSpots: 5,
      maxMs: 120_000,
      openItemId: open.id,
      closeItemId: null,
      positions: ["first", "last"],
      adSourceId: null,
      archived: false,
    });

    // The programme says it with its tune, and the form that opens on it says what was typed.
    let told = await readProgramme(...at);
    let type = told.breakTypes[made.id];
    if (!type) throw new Error("the break type is the station's");
    expect(type).toMatchObject({
      expectedMs: 90_000,
      lengthMs: 93_000,
      opensWith: { itemId: open.id, title: "Ads open" },
    });
    expect(typedBreakTypeOf(type)).toMatchObject({
      name: "Top of the hour",
      usual: "1:30",
      mostSpots: "5",
      mostTime: "2:00",
      closes: null,
      positions: ["first", "last"],
    });
    expect(breakTypeChange(type, typedBreakTypeOf(type))).toBeNull();
    expect(typeRows(told, null, polder.id, "en").map((row) => [row.name, row.usual, row.checks])).toEqual([
      ["Top of the hour", "1:33", [{ word: "In no clock", tone: "warning" }]],
    ]);

    // A name the station has is the API's to say, at the name; a tune that is not in the library too.
    const taken = await failure(makeBreakType(...at, { ...body, name: "top of the hour" }));
    expect([taken.status, nameRefused(taken)]).toEqual([409, "This name is in use already at this station."]);
    const stray = await failure(
      makeBreakType(...at, { ...body, name: "Elsewhere", closeItemId: "itm_00000000000000000000000000" }),
    );
    expect(issueWords(stray, "")).toBe("Names something that does not exist at this station.");
    // What the form refuses, the API refuses too.
    expect(breakTypeProblems({ ...typed, mostSpots: "101" }, "en").mostSpots).toBeDefined();
    expect((await failure(makeBreakType(...at, { ...body, name: "Too many", maxSpots: 101 }))).status).toBe(400);
    expect(breakTypeProblems({ ...typed, mostTime: "0" }, "en").mostTime).toBeDefined();
    expect((await failure(makeBreakType(...at, { ...body, name: "No time", maxMs: 0 }))).status).toBe(400);

    // A change sends only what differs: the limits go, the tune moves to the end, every place may be asked for.
    const next = withPosition(
      { ...typedBreakTypeOf(type), mostSpots: "", usual: "3:00", opens: null, closes: tune },
      "second",
      true,
    );
    expect(limitNote(next, "en")).toBe(
      "Its spots usually take 3:00, which is more than the 2:00 they may: an hour is planned with an ad break that cannot be filled that far.",
    );
    const change = breakTypeChange(type, next);
    expect(change).toEqual({
      expectedMs: 180_000,
      maxSpots: null,
      openItemId: null,
      closeItemId: open.id,
      positions: ["first", "second", "last"],
    });
    if (change === null) throw new Error("the form differs");
    expect(await changeBreakType(...at, made.id, change)).toMatchObject({
      name: "Top of the hour",
      expectedMs: 180_000,
      maxSpots: null,
      maxMs: 120_000,
      openItemId: null,
      closeItemId: open.id,
      positions: ["first", "second", "last"],
    });
    told = await readProgramme(...at);
    type = told.breakTypes[made.id];
    if (!type) throw new Error("the break type is the station's");
    expect(type).toMatchObject({ opensWith: null, closesWith: { itemId: open.id }, lengthMs: 183_000 });
    expect(breakTypeChange(type, next)).toBeNull();

    // Put away and brought back, each after a question that says what becomes of its breaks.
    expect(awayTypeWords(type, 0, "en")).toMatchObject({
      question: 'Archive "Top of the hour"?',
      said: "No clock of the week has an ad break of it. No campaign is planned into it while it is archived.",
    });
    expect((await changeBreakType(...at, made.id, { archived: true })).archived).toBe(true);
    told = await readProgramme(...at);
    const away = told.breakTypes[made.id];
    if (!away) throw new Error("a break type put away is still the station's");
    expect(typeRows(told, null, polder.id, "en").map((row) => row.checks)).toEqual([
      [{ word: "Archived", tone: "neutral" }],
    ]);
    expect(awayTypeWords(away, 0, "en").question).toBe('Bring "Top of the hour" back?');
    expect((await changeBreakType(...at, made.id, { archived: false })).archived).toBe(false);

    // Who only looks changes nothing; at a station they have no role at, it does not exist.
    const [after] = Object.keys((await readProgramme(viewer, scene.orgId, dune.id)).breakTypes);
    if (!after) throw new Error("the first station has break types");
    expect((await failure(makeBreakType(viewer, scene.orgId, dune.id, body))).status).toBe(403);
    expect((await failure(changeBreakType(viewer, scene.orgId, dune.id, after, { archived: true }))).status).toBe(403);
    expect((await failure(makeBreakType(viewer, scene.orgId, polder.id, body))).status).toBe(404);
    expect((await failure(changeBreakType(...at, "brk_00000000000000000000000000", { name: "Nobody's" }))).status).toBe(
      404,
    );

    // The second station keeps it put away: no clock has it, and nothing of it plays.
    await changeBreakType(...at, made.id, { archived: true });
  });

  test("an ad source's file of the day sent in, read by anyone at the station without whose an unknown spot is", async () => {
    const [dune] = scene.stations;
    if (!dune) throw new Error("the scene has a station");
    const owner = browser(app, scene.owner).api;
    const viewer = browser(app).api;
    await signIn(viewer, { email: scene.viewer.email, password: viewerPassword });
    const types = (await readProgramme(owner, scene.orgId, dune.id)).breakTypes;

    // The network's planner, since the break setup: its break "15" is the first Network break of an hour.
    const [source, ...others] = await readAdSources(viewer, scene.orgId, dune.id);
    if (!source) throw new Error("the station has an ad source");
    expect(others).toEqual([]);
    expect(mappingRows(source, types, "en")).toEqual([{ key: "15", stands: "Network, the first of the hour" }]);
    const today = todayAt(app.now(), dune.timezone);
    const tomorrow = dayFrom(today, 1);
    expect(await readSourceDays(viewer, scene.orgId, dune.id, source.id, today, 7)).toEqual([]);

    // A file for tomorrow, sent as the planner wrote it: no clock has the break, and nobody has the code.
    const line = `${tomorrow.replaceAll("-", "")}0815 ${"XX00000001".padEnd(20)} ${"Made up".padEnd(40)} ${"Somebody".padEnd(25)}`;
    const file = new Blob([`${line}\r\n`]);
    const received = await sendSourceDay(owner, scene.orgId, dune.id, source.id, tomorrow, file, "tomorrow.asc");
    expect(received).toMatchObject({ day: tomorrow, fileName: "tomorrow.asc", breaks: 1, spots: 1, hoursChanged: 0 });
    expect(receivedWords(received, "en")).toContain("1 ad break, 1 spot. No hour changed");
    // A file for another day than it says is refused, in the API's words.
    const refused = await failure(sendSourceDay(owner, scene.orgId, dune.id, source.id, today, file, "a.asc"));
    expect(refused.status).toBe(400);

    // The owner sees whose the spot is; the viewer reads the day without it.
    const seen = await readSourceDays(owner, scene.orgId, dune.id, source.id, today, 7);
    const looked = await readSourceDays(viewer, scene.orgId, dune.id, source.id, today, 7);
    expect(seen.map((one) => one.problems.map((problem) => problemWords(problem, types, "en")))).toEqual([
      ["08:15: the clock of that hour has no Network, the first of the hour, so its spot has nowhere to play."],
    ]);
    expect(dayRows(today, looked, "en").map((row) => row.came?.spots ?? null)).toEqual([
      null,
      1,
      null,
      null,
      null,
      null,
      null,
    ]);
    expect(
      (await failure(sendSourceDay(viewer, scene.orgId, dune.id, source.id, tomorrow, file, "a.asc"))).status,
    ).toBe(403);

    // The form says the source back as it is; a second source by its name is refused, a change by who only looks too.
    const body = sourceBodyOf(typedSourceOf(source));
    if (body === null) throw new Error("the form can be read");
    expect(await saveAdSource(owner, scene.orgId, dune.id, source.id, body)).toEqual(source);
    const twice = await failure(
      makeAdSource(owner, scene.orgId, dune.id, { ...body, name: "NETWORK ads", breaks: [] }),
    );
    expect(twice.status).toBe(409);
    expect((await failure(saveAdSource(viewer, scene.orgId, dune.id, source.id, body))).status).toBe(403);
    // A break that is not filled yet, named twice, is the form's to refuse before anything is sent.
    expect(sourceBodyOf(withBreak(typedSourceOf(source), "x"))).toBeNull();
    // The same body again kept the day that came in: nothing about the breaks changed.
    expect(await readSourceDays(owner, scene.orgId, dune.id, source.id, today, 7)).toEqual(seen);
  });

  test("a feed made, changed, put away and brought back by who programmes the station; its password never comes back", async () => {
    const [dune, polder] = scene.stations;
    if (!dune || !polder) throw new Error("the scene has two stations");
    programme ??= await addProgramme(app, scene);
    const owner = browser(app, scene.owner).api;
    const viewer = browser(app).api;
    await signIn(viewer, { email: scene.viewer.email, password: viewerPassword });
    const at = [owner, scene.orgId, polder.id] as const;
    expect(await readFeeds(...at)).toEqual([]);

    // A tune is an item of the library, found as the form's picker finds it.
    const [open] = (await readItems(owner, scene.orgId, pickerAsked("Ads open"))).items;
    if (!open) throw new Error("the scene has an opening tune");
    const tune = tuneOf(open);
    const tunes = { opens: tune, closes: null, instead: tune };

    // A new feed is sent whole, as the form reads it: the traffic, read from an agency's server.
    const typed: TypedFeed = {
      ...blankFeed(),
      name: " Traffic ",
      kind: "other",
      usual: "1:00",
      opens: tune,
      from: "ftp",
      server: "FTP.Traffic.test",
      file: "radio/traffic.mp3",
      account: "polder",
      password: "not a real one",
      every: "10",
      fresh: "max_age",
      maxAge: "45",
      lead: "5",
      without: "item",
      instead: tune,
    };
    expect(feedProblems(typed)).toEqual({});
    const body = newFeedOf(typed);
    if (body === null) throw new Error("the form can be read");
    const server = {
      kind: "ftp",
      host: "ftp.traffic.test",
      port: 21,
      path: "radio/traffic.mp3",
      username: "polder",
      secure: false,
    } as const;
    const made = await makeFeed(...at, body);
    expect(made).toEqual({
      id: made.id,
      name: "Traffic",
      kind: "other",
      expectedMs: 60_000,
      introItemId: open.id,
      outroItemId: null,
      source: server,
      hasPassword: true,
      checkEveryMin: 10,
      freshRule: "max_age",
      maxAgeMin: 45,
      leadMin: 5,
      fallback: "item",
      fallbackItemId: open.id,
      archived: false,
    });
    // The password went in, and nothing gives it back.
    expect(JSON.stringify(made)).not.toContain("not a real one");
    expect(JSON.stringify(await readFeeds(...at))).not.toContain("not a real one");

    // The form that opens on it says what was typed, without the password, and sends nothing as it stands.
    const opened = typedFeedOf(made, tunes);
    expect(opened).toMatchObject({
      name: "Traffic",
      usual: "1:00",
      from: "ftp",
      server: "ftp.traffic.test",
      port: "21",
      account: "polder",
      password: "",
      every: "10",
      maxAge: "45",
      lead: "5",
    });
    expect(feedChange(made, opened)).toBeNull();
    expect(passwordStanding(made, opened)).toBe("kept");
    // The Bulletins page lists it. No clock has it, so no airing is planned.
    const listed = await readBulletins(...at);
    expect(listed.feeds.map((feed) => [feed.name, feed.sourceKind, feed.next])).toEqual([["Traffic", "ftp", null]]);

    // A name the station has is the API's to say, at the name; an item that is not in the library too.
    const taken = await failure(makeFeed(...at, { ...body, name: "traffic" }));
    expect([taken.status, nameRefused(taken)]).toEqual([409, "This name is in use already at this station."]);
    const stray = await failure(
      makeFeed(...at, { ...body, name: "Elsewhere", fallbackItemId: "itm_00000000000000000000000000" }),
    );
    expect(issueWords(stray, "")).toBe("Names something that does not exist at this station.");
    // What the form refuses, the API refuses too, and its words land at the same field.
    expect(feedProblems({ ...typed, server: "ftp://traffic.test" }).server).toBeDefined();
    const noName = await failure(
      makeFeed(...at, {
        ...body,
        name: "No server",
        source: { ...server, host: "ftp://x" },
      }),
    );
    expect(feedRefusedWords(noName).server).toBe("Must be the server's name, such as ftp.example.com.");
    const inTheClear = { kind: "http", url: "http://files.traffic.test/now.mp3", username: "polder" } as const;
    expect(feedProblems({ ...typed, from: "http", address: inTheClear.url }).address).toBeDefined();
    const clear = await failure(makeFeed(...at, { ...body, name: "In the clear", source: inTheClear }));
    expect(feedRefusedWords(clear).account).toBe("A name and password need an https:// address.");
    const forNobody = await failure(makeFeed(...at, { ...body, name: "Sent in", source: { kind: "upload" } }));
    expect(feedRefusedWords(forNobody).password).toBe("A feed that people upload to has no password.");
    expect((await readFeeds(...at)).map((feed) => feed.name)).toEqual(["Traffic"]);

    // A change sends only what differs. Another file on the same server keeps the password.
    const change = feedChange(made, { ...opened, file: "radio/traffic-short.mp3", usual: "1:30", lead: "10" });
    expect(change).toEqual({
      expectedMs: 90_000,
      source: { ...server, path: "radio/traffic-short.mp3" },
      leadMin: 10,
    });
    if (change === null) throw new Error("the form differs");
    let saved = await changeFeed(...at, made.id, change);
    expect(saved).toMatchObject({ expectedMs: 90_000, leadMin: 10, hasPassword: true, maxAgeMin: 45 });

    // Another server is another place: the form says the password is not sent there, and the API forgets it.
    const moved = { ...typedFeedOf(saved, tunes), server: "ftp.other.test" };
    expect(passwordStanding(saved, moved)).toBe("dropped");
    saved = await changeFeed(...at, made.id, feedChange(saved, moved) ?? {});
    expect(saved).toMatchObject({ source: { host: "ftp.other.test" }, hasPassword: false });
    // Typed anew it is kept again; forgotten when asked.
    saved = await changeFeed(
      ...at,
      made.id,
      feedChange(saved, { ...typedFeedOf(saved, tunes), password: "another" }) ?? {},
    );
    expect(saved.hasPassword).toBe(true);
    const forget = feedChange(saved, { ...typedFeedOf(saved, tunes), forget: true });
    expect(forget).toEqual({ password: null });
    saved = await changeFeed(...at, made.id, forget ?? {});
    expect(saved.hasPassword).toBe(false);

    // From now on people send it in: what belonged to the source and to the rules left behind goes.
    const sentIn = feedChange(saved, { ...typedFeedOf(saved, tunes), from: "upload", fresh: "any", without: "skip" });
    expect(sentIn).toEqual({
      source: { kind: "upload" },
      freshRule: "any",
      maxAgeMin: null,
      fallback: "skip",
      fallbackItemId: null,
    });
    saved = await changeFeed(...at, made.id, sentIn ?? {});
    expect(saved).toMatchObject({
      source: { kind: "upload" },
      maxAgeMin: null,
      fallbackItemId: null,
      checkEveryMin: 10,
    });
    expect(feedChange(saved, typedFeedOf(saved, { ...tunes, instead: null }))).toBeNull();

    // Put away and brought back, each after a question that says what stops and which clocks have it.
    const clocks = (await readProgramme(...at)).clocks;
    expect(
      awayFeedWords(
        { name: saved.name, archived: false, fetched: false, standsIn: false },
        clocksWith(clocks, made.id),
        "en",
      ),
    ).toMatchObject({
      question: 'Archive "Traffic"?',
      said: "Its bulletins no longer go to the box, and none can be uploaded. No clock has it.",
    });
    expect((await changeFeed(...at, made.id, { archived: true })).archived).toBe(true);
    // It leaves the Bulletins page, and stays among the feeds to set up.
    expect((await readBulletins(...at)).feeds).toEqual([]);
    expect((await readFeeds(...at)).map((feed) => [feed.name, feed.archived])).toEqual([["Traffic", true]]);
    expect((await changeFeed(...at, made.id, { archived: false })).archived).toBe(false);
    expect((await readBulletins(...at)).feeds.map((feed) => feed.name)).toEqual(["Traffic"]);

    // The first station's news is in a clock: the question names it.
    const [news] = await readFeeds(owner, scene.orgId, dune.id);
    if (!news) throw new Error("the first station has the news");
    const having = clocksWith((await readProgramme(owner, scene.orgId, dune.id)).clocks, news.id);
    expect(having).toEqual(["Daytime"]);
    expect(
      awayFeedWords({ name: news.name, archived: false, fetched: false, standsIn: false }, having, "en").said,
    ).toBe(
      'Its bulletins no longer go to the box, and none can be uploaded. "Daytime" still has it: its place in an hour is planned all the same and plays nothing. Take it out of the clock as well.',
    );

    // Who only looks changes nothing; at a station they have no role at, it does not exist.
    expect((await failure(makeFeed(viewer, scene.orgId, dune.id, body))).status).toBe(403);
    expect((await failure(changeFeed(viewer, scene.orgId, dune.id, news.id, { archived: true }))).status).toBe(403);
    expect((await failure(makeFeed(viewer, scene.orgId, polder.id, body))).status).toBe(404);
    expect((await failure(readFeeds(viewer, scene.orgId, polder.id))).status).toBe(404);
    expect((await failure(changeFeed(...at, "fed_00000000000000000000000000", { name: "Nobody's" }))).status).toBe(404);

    // The second station keeps it put away: no clock has it, and nothing of it plays.
    await changeFeed(...at, made.id, { archived: true });
  });

  test("a station's boxes set up: a code that enrols one machine, once; which box is on air; access taken away", async () => {
    const [dune, polder] = scene.stations;
    if (!dune || !polder) throw new Error("the scene has two stations");
    const owner = browser(app, scene.owner).api;
    const viewer = browser(app).api;
    await signIn(viewer, { email: scene.viewer.email, password: viewerPassword });
    const at = [owner, scene.orgId, polder.id] as const;
    const boxes = () => readBoxes(...at);
    const named = async (name: string) => {
      const box = (await boxes()).find((one) => one.name === name);
      if (!box) throw new Error(`no box called ${name}`);
      return box;
    };
    const words = async (name: string) => setupWords(await named(name), polder.timezone, app.now());
    /** A machine that enrols with a code: what the API answers it. */
    const enrol = (code: string) =>
      app.box("POST", "/enrol", { body: { code, publicKey: newBoxKey().publicKey, agentVersion: "2027.1.0" } });
    const CODE = /^[BCDFGHJKLNPRSTVX]{5} [BCDFGHJKLNPRSTVX]{5} [BCDFGHJKLNPRSTVX]{5}$/;

    expect(boxesWords(await boxes())).toBe("No box yet");

    // A station's first box is on air, and waits for its machine for a day.
    const made = await makeBox(...at, "  Mast ");
    expect(made.code).toMatch(CODE);
    expect(made.box).toMatchObject({
      name: "Mast",
      role: "on_air",
      state: "pending",
      enrolledAt: null,
      revokedAt: null,
    });
    expect(new Date(made.box.codeExpiresAt ?? 0).getTime() - app.now().getTime()).toBe(24 * 3_600_000);
    expect(await words("Mast")).toMatchObject({ badge: "Waiting for its machine", tone: "neutral" });
    expect(boxesWords(await boxes())).toBe("1 box · Mast is on air");
    // What is read afterwards never holds the code.
    expect(JSON.stringify(await boxes())).not.toContain(made.code);

    // Another code: the first one enrols nothing any more, the new one does, once.
    const again = await newBoxCode(...at, made.box.id);
    expect(again.code).toMatch(CODE);
    expect(again.code).not.toBe(made.code);
    const stale = await enrol(made.code);
    expect(stale.status).toBe(400);
    expect(await stale.json()).toMatchObject({ error: { code: "code_not_valid" } });
    // As a person types it: small letters, and no spaces.
    expect((await enrol(again.code.toLowerCase().replaceAll(" ", ""))).status).toBe(200);
    expect((await enrol(again.code)).status).toBe(400);
    const mast = await named("Mast");
    expect(mast).toMatchObject({ state: "enrolled", codeExpiresAt: null, agentVersion: "2027.1.0" });
    expect(mast.enrolledAt).toBe(app.now().toISOString());
    expect(await words("Mast")).toEqual({ badge: "Enrolled", tone: "ok", said: null });

    // A code for a box that has a machine: the machine keeps working, and the settings say what is out.
    const third = await newBoxCode(...at, made.box.id);
    expect(third.box).toMatchObject({ state: "enrolled" });
    expect(third.box.codeExpiresAt).not.toBeNull();
    expect((await words("Mast")).said).toMatch(
      /^A new code is out until \d+ \w+ \d\d:\d\d\. The machine that uses it takes this box's place;/,
    );

    // A second box stands by until it is put on air; the one that was on air then stands by.
    const spare = await makeBox(...at, "Spare");
    expect(spare.box).toMatchObject({ role: "standby", state: "pending" });
    expect(boxesWords(await boxes())).toBe("2 boxes · Mast is on air");
    expect(actsOf(spare.box)).toEqual(["rename", "on_air", "code", "revoke"]);
    expect(askWords("on_air", spare.box, await boxes()).said).toStartWith("Mast is on air now and will stand by.");
    expect(await changeBox(...at, spare.box.id, { role: "on_air" })).toMatchObject({ role: "on_air" });
    expect((await boxes()).map((box) => [box.name, box.role])).toEqual([
      ["Mast", "standby"],
      ["Spare", "on_air"],
    ]);

    // Another name; one that says nothing is refused.
    expect(await changeBox(...at, spare.box.id, { name: "Spare rack" })).toMatchObject({ name: "Spare rack" });
    const blank = await failure(changeBox(...at, spare.box.id, { name: "   " }));
    expect([blank.status, blank.code]).toEqual([400, "invalid_request"]);
    expect((await failure(makeBox(...at, ""))).status).toBe(400);

    // No box on air: the next one made is on air again.
    expect(await changeBox(...at, spare.box.id, { role: "standby" })).toMatchObject({ role: "standby" });
    expect(boxesWords(await boxes())).toBe("2 boxes · none is on air");
    expect(await changeBox(...at, made.box.id, { role: "on_air" })).toMatchObject({ role: "on_air" });

    // Access taken away: for good, its code with it, and listed after the others.
    const gone = await revokeBox(...at, made.box.id);
    expect(gone).toMatchObject({ state: "revoked", codeExpiresAt: null });
    expect(gone.revokedAt).toBe(app.now().toISOString());
    expect((await enrol(third.code)).status).toBe(400);
    expect(actsOf(gone)).toEqual([]);
    expect(await words("Mast")).toMatchObject({ badge: "Access taken away" });
    expect(listedBoxes(await boxes()).map((box) => box.name)).toEqual(["Spare rack", "Mast"]);
    expect(boxesWords(await boxes())).toBe("1 box · none is on air");
    const renamed = await failure(changeBox(...at, gone.id, { name: "Mast again" }));
    expect([renamed.status, renamed.code]).toEqual([409, "box_revoked"]);
    const coded = await failure(newBoxCode(...at, gone.id));
    expect([coded.status, coded.code]).toEqual([409, "box_revoked"]);
    // Taking it away twice changes nothing.
    expect(await revokeBox(...at, gone.id)).toEqual(gone);

    // Reading is for everybody at a station; setting up is an admin's.
    const rack = scene.boxId;
    const theirs = [viewer, scene.orgId, dune.id] as const;
    expect((await failure(makeBox(...theirs, "Mine"))).status).toBe(403);
    expect((await failure(changeBox(...theirs, rack, { name: "Mine" }))).status).toBe(403);
    expect((await failure(changeBox(...theirs, rack, { role: "standby" }))).status).toBe(403);
    expect((await failure(newBoxCode(...theirs, rack))).status).toBe(403);
    expect((await failure(revokeBox(...theirs, rack))).status).toBe(403);
    expect((await readBoxes(...theirs)).map((box) => [box.name, box.role, box.state])).toEqual([
      ["Studio rack", "on_air", "enrolled"],
    ]);
    // A box of another station is not there, and neither is one nobody made.
    expect((await failure(changeBox(...at, rack, { name: "Theirs" }))).status).toBe(404);
    expect((await failure(revokeBox(...at, "box_00000000000000000000000000"))).status).toBe(404);
    expect((await failure(newBoxCode(...at, "../../me"))).status).toBe(404);
  });

  test("a station's streams set up: an address is judged, listened to when asked, changed, and let go", async () => {
    const [dune, polder] = scene.stations;
    if (!dune || !polder) throw new Error("the scene has two stations");
    const owner = browser(app, scene.owner).api;
    const viewer = browser(app).api;
    await signIn(viewer, { email: scene.viewer.email, password: viewerPassword });
    const at = [owner, scene.orgId, polder.id] as const;
    expect(await readStreams(...at)).toEqual([]);

    // What is no public stream is refused in the API's own words, for the field it is about.
    const refusal = async (url: string) =>
      issueWords(await failure(makeStream(...at, { name: "Radio Polder", url })), "url");
    expect(await refusal("ftp://stream.radiopolder.test/live")).toBe(
      "Must be a web address that starts with http:// or https://.",
    );
    expect(await refusal("https://dj:secret@stream.radiopolder.test/live")).toBe(
      "Leave the name and password out: a public stream has none.",
    );
    // The screen says the first two before they are sent; where an address lies only the API knows.
    expect(addressProblem("ftp://stream.radiopolder.test/live")).not.toBeNull();
    expect(addressProblem("https://dj:secret@stream.radiopolder.test/live")).not.toBeNull();
    expect(addressProblem("http://192.168.1.20:8000/live")).toBeNull();
    expect(await refusal("http://192.168.1.20:8000/live")).toBe("This address is not on the public internet.");
    expect(await readStreams(...at)).toEqual([]);

    // Added: nothing is known of it until it is listened to.
    const made = await makeStream(...at, { name: " Radio Polder ", url: "https://stream.radiopolder.test" });
    expect(made).toMatchObject({
      name: "Radio Polder",
      url: "https://stream.radiopolder.test/",
      state: "unknown",
      checkedAt: null,
    });
    expect(unheardWords(made)).toStartWith("Tinbox has not listened to it yet.");
    expect(streamChange(made, { name: "Radio Polder", url: "https://stream.radiopolder.test" })).toBeNull();
    const taken = await failure(makeStream(...at, { name: "Radio Polder", url: "https://other.radiopolder.test/" }));
    expect([taken.status, taken.code]).toEqual([409, "name_taken"]);

    // Listened to when asked: sound, not twice within ten seconds, then silence, then no stream at all.
    streamsSound(app, "sound");
    const heard = await listenToStream(...at, made.id);
    expect(heard).toMatchObject({ state: "ok", checkedAt: app.now().toISOString(), hearsSilence: true });
    expect(streamWords(heard)).toEqual({ tone: "ok", word: "Sound" });
    expect(unheardWords(heard)).toBeNull();
    const soon = await failure(listenToStream(...at, made.id));
    expect([soon.status, soon.code]).toEqual([409, "too_soon"]);
    app.advance(11_000);
    streamsSound(app, "silent");
    const silent = await listenToStream(...at, made.id);
    expect(silent).toMatchObject({ state: "silent", badSince: app.now().toISOString() });
    app.advance(11_000);
    streamsSound(app, "down");
    const down = await listenToStream(...at, made.id);
    expect(down).toMatchObject({ state: "down", badSince: silent.badSince });
    expect(down.trouble).toStartWith("The stream's server says there is no stream at this address.");
    expect(streamsWords(await readStreams(...at))).toBe("1 stream · 1 is not well");

    // Another name keeps what was heard; another address forgets it.
    const renamed = await changeStream(...at, made.id, { name: "Radio Polder 128" });
    expect(renamed).toMatchObject({ name: "Radio Polder 128", state: "down", checkedAt: down.checkedAt });
    const moved = await changeStream(...at, made.id, { url: "https://stream.radiopolder.test/128.mp3" });
    expect(moved).toMatchObject({
      url: "https://stream.radiopolder.test/128.mp3",
      state: "unknown",
      checkedAt: null,
      trouble: null,
      badSince: null,
    });

    // Let go: no longer listed, and there is nothing left to listen to.
    await dropStream(...at, made.id);
    expect(await readStreams(...at)).toEqual([]);
    const gone = await failure(listenToStream(...at, made.id));
    expect([gone.status, gone.code]).toEqual([409, "archived"]);
    streamsSound(app, "sound");

    // Reading is for everybody at a station; setting up is an admin's.
    const theirs = [viewer, scene.orgId, dune.id] as const;
    const [live] = await readStreams(...theirs);
    if (!live) throw new Error("Radio Dune has a stream");
    expect((await failure(makeStream(...theirs, { name: "Mine", url: "https://mine.test/" }))).status).toBe(403);
    expect((await failure(changeStream(...theirs, live.id, { name: "Mine" }))).status).toBe(403);
    expect((await failure(dropStream(...theirs, live.id))).status).toBe(403);
    expect((await failure(listenToStream(...theirs, live.id))).status).toBe(403);
    // A stream of another station is not there.
    expect((await failure(changeStream(...at, live.id, { name: "Theirs" }))).status).toBe(404);
    expect((await failure(listenToStream(...at, "../../me"))).status).toBe(404);
  });

  test("who is told about a station's alerts: its admins and the owners, until somebody is chosen", async () => {
    const [dune, polder] = scene.stations;
    if (!dune || !polder) throw new Error("the scene has two stations");
    const owner = browser(app, scene.owner).api;
    const viewer = browser(app).api;
    await signIn(viewer, { email: scene.viewer.email, password: viewerPassword });
    const at = [owner, scene.orgId, dune.id] as const;

    // Nobody is chosen: the owner hears of everything, and whoever can see the station could.
    const before = await readRecipients(...at);
    expect(before.recipients).toEqual([]);
    expect(before.told).toEqual([{ userId: scene.owner.userId, name: "owner", minSeverity: "warning" }]);
    expect(before.candidates.map((person) => person.name)).toEqual(["owner", "viewer"]);
    expect(toldWords(before)).toBe("1 person is told");
    expect(defaultWords(before)).toContain("That is owner now.");
    expect(choicesOf(before).map((choice) => [choice.name, choice.wants])).toEqual([
      ["owner", "warning"],
      ["viewer", "none"],
    ]);

    // The viewer hears of errors too: both are chosen from now on.
    const form = withChoice(choicesOf(before), scene.viewer.userId, "error");
    const after = await writeRecipients(...at, chosenOf(form));
    expect(after.recipients).toEqual(after.told);
    expect(after.told.map((person) => [person.name, person.minSeverity])).toEqual([
      ["owner", "warning"],
      ["viewer", "error"],
    ]);
    expect(defaultWords(after)).toBeNull();
    expect(toldWords(after)).toBe("2 people are told");
    expect(await readRecipients(...at)).toEqual(after);

    // Nobody told at all cannot be chosen: an empty list leaves it to the owners and admins again.
    const nobody = choicesOf(after).map((choice) => ({ ...choice, wants: "none" as const }));
    expect(savingWords(nobody)).not.toBeNull();
    const cleared = await writeRecipients(...at, chosenOf(nobody));
    expect(cleared).toEqual(before);

    // Who cannot see the station cannot be told about it.
    const stranger = await failure(
      writeRecipients(...at, [{ userId: "usr_00000000000000000000000000", minSeverity: "error" }]),
    );
    expect([stranger.status, stranger.code]).toEqual([400, "not_at_station"]);
    // At the other station the viewer is nobody.
    const there = await readRecipients(owner, scene.orgId, polder.id);
    expect(there.candidates.map((person) => person.name)).toEqual(["owner"]);
    const theirs = await failure(
      writeRecipients(owner, scene.orgId, polder.id, [{ userId: scene.viewer.userId, minSeverity: "error" }]),
    );
    expect(theirs.code).toBe("not_at_station");

    // Who is told is the admins' to read and to say.
    expect((await failure(readRecipients(viewer, scene.orgId, dune.id))).status).toBe(403);
    expect((await failure(writeRecipients(viewer, scene.orgId, dune.id, []))).status).toBe(403);
    expect((await failure(readRecipients(viewer, scene.orgId, polder.id))).status).toBe(404);
  });

  test("a station's studio devices set up: a model is picked, the API judges address and community, and a community never comes back", async () => {
    const [dune, polder] = scene.stations;
    if (!dune || !polder) throw new Error("the scene has two stations");
    const owner = browser(app, scene.owner).api;
    const viewer = browser(app).api;
    await signIn(viewer, { email: scene.viewer.email, password: viewerPassword });
    const at = [owner, scene.orgId, polder.id] as const;
    expect(await readDevices(...at)).toEqual([]);

    // The models Tinbox reads, each with what to do at the device and what the box reads of it.
    const drivers = await readDrivers(...at);
    expect(drivers.map((driver) => driver.name).toSorted()).toEqual(["Any SNMP device", "UPS (standard UPS-MIB)"]);
    const ups = drivers.find((driver) => driver.id === "ups-rfc1628");
    if (!ups) throw new Error("the UPS driver is one of Tinbox's own");
    expect(ups.setup).toStartWith("Switch on SNMP");
    expect(readsWords(ups)).toStartWith("The box reads its power source, battery, time on battery, ");
    expect(readsWords(ups)).toContain("An alert is raised when the device stops answering, and by its power source, ");

    // What shows at a glance is said before it is sent; which address a device can have, and
    // what a community may look like, the API says in words for the field.
    const form = {
      ...blankDevice(),
      name: " UPS at the mast ",
      driver: ups.id,
      host: "127.0.0.1",
      community: "made-up-for-tests",
    };
    expect(deviceProblems(blankDevice(), drivers)).toHaveProperty("driver");
    expect(deviceProblems(form, drivers)).toEqual({});
    const itself = await failure(makeDevice(...at, newDeviceOf(form)));
    expect(itself.status).toBe(400);
    expect(issueWords(itself, "host")).toBe("This address is the box itself.");
    expect(issueWords(itself, "community")).toBeNull();
    const spaced = await failure(
      makeDevice(...at, newDeviceOf({ ...form, host: "192.168.7.20", community: " made-up-for-tests" })),
    );
    expect(issueWords(spaced, "community")).toBe("There is a space at the start or the end.");
    expect(issueWords(spaced, "host")).toBeNull();
    const unread = await failure(
      makeDevice(...at, newDeviceOf({ ...form, host: "192.168.7.20", driver: "no-such-model" })),
    );
    expect([unread.status, unread.code]).toEqual([409, "no_driver"]);
    expect(await readDevices(...at)).toEqual([]);

    // Added: nothing is known of it until a box on air has asked it, and its community is nowhere in the answer.
    const made = await makeDevice(...at, newDeviceOf({ ...form, host: " 192.168.7.20 " }));
    expect(made).toMatchObject({
      name: "UPS at the mast",
      driver: "ups-rfc1628",
      model: "UPS (standard UPS-MIB)",
      host: "192.168.7.20",
      port: 161,
      snmpVersion: "v2c",
      pollEveryS: 30,
      state: "unknown",
      toldAt: null,
    });
    expect(JSON.stringify(made)).not.toContain("made-up-for-tests");
    expect(JSON.stringify(await readDevices(...at))).not.toContain("made-up-for-tests");
    // This station's boxes: one shut out, one that no machine has enrolled as.
    expect(unreadWords(made, await readBoxes(...at))).toBe(
      "No box is on air at this station, so nothing asks this device.",
    );
    expect(typedOf(made).community).toBe("");
    expect(deviceChange(made, typedOf(made))).toBeNull();
    const taken = await failure(makeDevice(...at, newDeviceOf({ ...form, host: "192.168.7.21" })));
    expect([taken.status, taken.code]).toEqual([409, "name_taken"]);

    // Changed: only what differs is sent; another community is taken in and not given out.
    const calmer = deviceChange(made, { ...typedOf(made), name: "UPS under the mast", pollEveryS: "60" });
    expect(calmer).toEqual({ name: "UPS under the mast", pollEveryS: 60 });
    const renamed = await changeDevice(...at, made.id, calmer ?? {});
    expect(renamed).toMatchObject({ id: made.id, name: "UPS under the mast", pollEveryS: 60, host: "192.168.7.20" });
    expect(askedWords(renamed)).toBe("every minute, over SNMP v2c");
    const rekeyed = await changeDevice(...at, made.id, { community: "another-made-up" });
    expect(JSON.stringify(rekeyed)).not.toContain("another-made-up");
    expect(rekeyed).toEqual(renamed);
    const moved = deviceChange(renamed, {
      ...typedOf(renamed),
      port: "1161",
      snmpVersion: "v1",
      driver: "snmp-generic",
    });
    expect(startsOver(moved ?? {})).toBe(true);
    const elsewhere = await changeDevice(...at, made.id, moved ?? {});
    expect(elsewhere).toMatchObject({ model: "Any SNMP device", port: 1161, snmpVersion: "v1" });
    expect(addressWords(elsewhere)).toBe("192.168.7.20:1161");
    const wrong = await failure(changeDevice(...at, made.id, { host: "ups.radiopolder.test" }));
    expect(issueWords(wrong, "host")).toBe("Give the device's IP address, such as 192.168.1.101.");
    expect(devicesWords(await readDevices(...at))).toBe("1 device");

    // Let go: no longer listed, and its name is free again.
    await dropDevice(...at, made.id);
    expect(await readDevices(...at)).toEqual([]);
    const again = await makeDevice(...at, newDeviceOf({ ...form, name: "UPS under the mast", host: "192.168.7.20" }));
    await dropDevice(...at, again.id);
    expect(await readDevices(...at)).toEqual([]);

    // Setting devices up is the admins': a viewer reads how they fare and the models, and changes nothing.
    const [theirs] = await readDevices(viewer, scene.orgId, dune.id);
    if (!theirs) throw new Error("the first station has a UPS");
    expect((await readDrivers(viewer, scene.orgId, dune.id)).length).toBe(drivers.length);
    const fine = newDeviceOf({ ...form, host: "192.168.7.20" });
    expect((await failure(makeDevice(viewer, scene.orgId, dune.id, fine))).status).toBe(403);
    expect((await failure(changeDevice(viewer, scene.orgId, dune.id, theirs.id, { name: "Mine" }))).status).toBe(403);
    expect((await failure(dropDevice(viewer, scene.orgId, dune.id, theirs.id))).status).toBe(403);
    // A device of another station is not there.
    expect((await failure(changeDevice(...at, theirs.id, { name: "Theirs" }))).status).toBe(404);
    expect((await failure(dropDevice(...at, "../../me"))).status).toBe(404);
  });

  test("the organisation's people: who is in it and as what, an invitation sent, sent again and taken back, somebody changed and removed; all of it the owners'", async () => {
    const [dune, polder] = scene.stations;
    if (!dune || !polder) throw new Error("the scene has two stations");
    const owner = browser(app, scene.owner).api;
    const viewer = browser(app).api;
    await signIn(viewer, { email: scene.viewer.email, password: viewerPassword });
    const home = await readOrg(owner, scene.orgId);
    expect(home.permissions).toContain("org.manage");

    // Who is in it, by name: the owner, the viewer of one station, and who joined without a role.
    const before = await readMembers(owner, scene.orgId);
    expect(before.map((member) => [member.name, member.role])).toEqual([
      ["Noor", "member"],
      ["owner", "owner"],
      ["viewer", "member"],
    ]);
    expect(peopleWords(before)).toBe("3 people · 1 owner");
    const [noor, , theViewer] = before;
    if (!noor || !theViewer) throw new Error("three people are in the scene");
    expect(theViewer.email).toBe(scene.viewer.email);
    expect(roleLines(theViewer.stationRoles, home.stations)).toEqual([
      { stationId: dune.id, station: "Radio Dune", roles: "Viewer" },
    ]);
    expect(mayWords(noor)).toBe("No role at any station: sees none of them.");
    expect(await readInvitations(owner, scene.orgId)).toEqual([]);

    // An invitation: the API judges the address, and nobody is invited who is in already.
    const email = "ines@horizon.test";
    const form = withRole(withRole(blankStanding(), polder.id, "bulletin_editor", true), dune.id, "viewer", true);
    const asked = sentOf(form, home.stations);
    expect(asked.stationRoles).toEqual([
      { stationId: dune.id, role: "viewer" },
      { stationId: polder.id, role: "bulletin_editor" },
    ]);
    const noAddress = await failure(invite(owner, scene.orgId, { email: "ines at horizon", ...asked }));
    expect(noAddress.status).toBe(400);
    expect(emailSaid(noAddress)).toBe("Tinbox does not take this for a mail address.");
    const inAlready = await failure(invite(owner, scene.orgId, { email: scene.viewer.email, ...asked }));
    expect([inAlready.status, inAlready.code]).toEqual([409, "already_member"]);
    expect(emailSaid(inAlready)).toBe("This person is a member already.");

    // Sent: it is out for a week, as what was asked.
    const sent = await invite(owner, scene.orgId, { email, ...asked });
    expect(sent.email).toBe(email);
    const [out, ...others] = await readInvitations(owner, scene.orgId);
    if (!out) throw new Error("an invitation is out");
    expect(others).toEqual([]);
    expect(out).toMatchObject({ id: sent.id, email, expiresAt: sent.expiresAt, ...asked });
    expect(Date.parse(out.expiresAt) - Date.parse(out.createdAt)).toBe(7 * 24 * 60 * 60 * 1000);
    expect(againNote("Ines@Horizon.test", [out])).not.toBeNull();

    // Sent again: one invitation is out per address, and only the newest link works.
    const stranger = browser(app).api;
    const firstLink = app.invitationToken(email);
    const again = await invite(owner, scene.orgId, againOf(out, home.stations));
    expect(again.id).not.toBe(sent.id);
    expect((await readInvitations(owner, scene.orgId)).map((invited) => invited.id)).toEqual([again.id]);
    expect((await failure(readInvitation(stranger, firstLink))).status).toBe(404);
    const secondLink = app.invitationToken(email);
    expect((await readInvitation(stranger, secondLink)).email).toBe(email);

    // Taken back: nothing is out, and its link is like one that never was.
    await takeBackInvitation(owner, scene.orgId, again.id);
    expect(await readInvitations(owner, scene.orgId)).toEqual([]);
    expect((await failure(readInvitation(stranger, secondLink))).status).toBe(404);
    expect((await failure(takeBackInvitation(owner, scene.orgId, again.id))).status).toBe(404);

    // Accepted: who was invited is in, as what the invitation said, and sees those stations.
    await invite(owner, scene.orgId, { email, ...asked });
    const tab = browser(app);
    await acceptInvitation(tab.api, app.invitationToken(email), { name: "Ines", password: "x".repeat(PASSWORD_MIN) });
    expect(await readInvitations(owner, scene.orgId)).toEqual([]);
    const joined = (await readMembers(owner, scene.orgId)).find((member) => member.email === email);
    if (!joined) throw new Error("Ines is a member");
    expect([joined.name, joined.role, joined.stationRoles]).toEqual(["Ines", "member", asked.stationRoles]);
    expect((await readOrg(tab.api, scene.orgId)).stations.map((station) => station.name)).toEqual([
      "Radio Dune",
      "Radio Polder",
    ]);

    // A change says anew who somebody is: the roles that stay are sent with the one that is new.
    const promoted = withRole(withRole(standingOf(joined), dune.id, "viewer", false), dune.id, "programmer", true);
    await changeMember(owner, scene.orgId, joined.userId, sentOf(promoted, home.stations));
    const after = (await readMembers(owner, scene.orgId)).find((member) => member.userId === joined.userId);
    if (!after) throw new Error("Ines is still a member");
    expect(roleLines(after.stationRoles, home.stations)).toEqual([
      { stationId: dune.id, station: "Radio Dune", roles: "Programmer" },
      { stationId: polder.id, station: "Radio Polder", roles: "Bulletin editor" },
    ]);
    const theirs = await readOrg(tab.api, scene.orgId);
    expect(theirs.stations.find((station) => station.id === dune.id)?.permissions).toContain("programming.edit");
    expect(theirs.permissions).not.toContain("org.manage");
    // A station that does not exist is said of the roles.
    const nowhere = await failure(
      changeMember(owner, scene.orgId, joined.userId, {
        role: "member",
        stationRoles: [{ stationId: "stn_00000000000000000000000000", role: "viewer" }],
      }),
    );
    expect([nowhere.status, nowhere.issues.map((issue) => issue.path)]).toEqual([400, ["stationRoles"]]);

    // An owner holds no roles at the stations and may do everything, this included.
    await changeMember(owner, scene.orgId, joined.userId, sentOf({ ...promoted, role: "owner" }, home.stations));
    const two = await readMembers(owner, scene.orgId);
    expect(peopleWords(two)).toBe("4 people · 2 owners");
    expect(two.find((member) => member.userId === joined.userId)?.stationRoles).toEqual([]);
    expect((await readOrg(tab.api, scene.orgId)).permissions).toContain("org.manage");
    expect((await readMembers(tab.api, scene.orgId)).length).toBe(4);

    // An organisation keeps an owner: the screen says so before it is sent, and the API refuses it.
    await changeMember(owner, scene.orgId, joined.userId, sentOf(promoted, home.stations));
    const one = await readMembers(owner, scene.orgId);
    const me = one.find((member) => member.userId === scene.owner.userId);
    if (!me) throw new Error("the owner is a member");
    expect(changeProblem(me, blankStanding(), me.userId, one)).toStartWith("You are the only owner");
    const lastOne = await failure(changeMember(owner, scene.orgId, me.userId, blankStanding()));
    expect([lastOne.status, lastOne.code]).toEqual([409, "last_owner"]);
    expect(errorWords(lastOne)).toBe("An organisation keeps at least one owner.");
    expect((await failure(removeMember(owner, scene.orgId, me.userId))).code).toBe("last_owner");

    // Removed: out of the organisation, with an account that is in none.
    await removeMember(owner, scene.orgId, joined.userId);
    expect(await readMembers(owner, scene.orgId)).toEqual(before);
    expect((await readMe(tab.api)).orgs).toEqual([]);
    expect((await failure(readOrg(tab.api, scene.orgId))).status).toBe(404);
    expect((await failure(removeMember(owner, scene.orgId, joined.userId))).status).toBe(404);

    // Who is in the organisation is its owners' to read and to say.
    expect((await failure(readMembers(viewer, scene.orgId))).status).toBe(403);
    expect((await failure(readInvitations(viewer, scene.orgId))).status).toBe(403);
    expect((await failure(invite(viewer, scene.orgId, { email, ...asked }))).status).toBe(403);
    expect((await failure(changeMember(viewer, scene.orgId, noor.userId, asked))).status).toBe(403);
    expect((await failure(removeMember(viewer, scene.orgId, noor.userId))).status).toBe(403);
    expect((await failure(takeBackInvitation(viewer, scene.orgId, again.id))).status).toBe(403);
  });

  test("a station's bulletins: how each feed stands, a bulletin sent in, a source read now, and what came in", async () => {
    const [dune, polder] = scene.stations;
    if (!dune || !polder) throw new Error("the scene has two stations");
    programme ??= await addProgramme(app, scene);
    const owner = browser(app, scene.owner).api;
    const viewer = browser(app).api;
    await signIn(viewer, { email: scene.viewer.email, password: viewerPassword });
    const zone = dune.timezone;
    const at = (station: string) => [scene.orgId, station] as const;

    // The news is the station's one feed so far: people send it in, and one bulletin is in.
    const before = await readBulletins(owner, ...at(dune.id));
    expect(before.feeds.map((feed) => feed.name)).toEqual(["News"]);
    const [news] = before.feeds;
    if (!news?.edition) throw new Error("the news has a bulletin");
    expect(news).toMatchObject({
      kind: "news",
      sourceKind: "upload",
      freshRule: "any",
      leadMin: 15,
      fallback: "skip",
      check: null,
      alerts: [],
      edition: { origin: "upload", fileName: null, uploadedBy: { userId: scene.owner.userId, name: "owner" } },
      next: { state: "ready", plays: "bulletin", editionId: news.edition.id },
    });
    expect(arrivedWords(news.edition, "en")).toBe("Uploaded by owner");
    expect(feedLight(news, "en")).toEqual({ tone: "ok", word: "Ready" });
    expect(ruleLines(news, "en").map((line) => line.said)).toEqual([
      "Somebody uploads it here",
      "Whatever came in last",
      "15 min before it airs",
      "Nothing plays: the moment is skipped",
    ]);
    // The day lists its airings from the first hour that had a plan: nothing of Tinbox's played
    // in the hours before the station had one, so nothing is said of them.
    expect(news.airings.length).toBeGreaterThan(0);
    expect(news.airings.length).toBeLessThan(24);
    expect(airingsWords(news.airings, "en").note).toMatch(/^\d+ aired, \d+ to come(, \d+ without a fresh bulletin)?$/);
    expect(
      news.airings.filter(hasAired).every((airing) => ["Aired", "Skipped"].includes(airingWords(airing, "en").word)),
    ).toBe(true);
    expect(news.airings.filter((airing) => !hasAired(airing)).every((airing) => airing.state === "ready")).toBe(true);

    // The weather comes, which Tinbox reads itself. At half past, the weather of the next hour
    // has until about twenty to. A viewer reads all of it too.
    const feeds = await addBulletins(app, scene, programme);
    app.advance(untilMinute(app.now().getTime(), 30));
    const waiting = await readBulletins(viewer, ...at(dune.id));
    expect(waiting.feeds.map((feed) => [feed.name, feedLight(feed, "en").word])).toEqual([
      ["News", "Ready"],
      ["Weather", "Waiting"],
    ]);
    const weather = secondOf(waiting.feeds);
    expect(weather).toMatchObject({
      feedId: feeds.weatherId,
      kind: "weather",
      sourceKind: "http",
      freshRule: "max_age",
      maxAgeMin: 120,
      leadMin: 20,
      fallback: "stale",
      edition: null,
      check: null,
      next: { state: "waiting", plays: "nothing", editionId: null },
      alerts: [],
    });
    // Where it is read from is programming: this answer does not say.
    expect(JSON.stringify(waiting)).not.toContain("radiodune.test");
    // Who programmes the station is told, to change it. A viewer's answer names the kind alone:
    // not an answer the form reads, and the page never asks it for them.
    const setUp = await readFeeds(owner, ...at(dune.id));
    expect(setUp.find((feed) => feed.id === feeds.weatherId)?.source).toEqual({
      kind: "http",
      url: "https://weather.radiodune.test/today.mp3",
      username: null,
    });
    expect((await failure(readFeeds(viewer, ...at(dune.id)))).code).toBe("unreadable_reply");
    expect(ruleLines(weather, "en").map((line) => line.said)).toEqual([
      "Tinbox fetches it from a web address",
      "What came in at most 2 h before it airs",
      "20 min before it airs",
      "The last bulletin plays, however old",
    ]);
    // It airs after the time signal and the news, a little past three minutes into the hour.
    expect(feedLine(weather, zone, new Date(waiting.now), "en")).toMatch(/^Weather · next \d\d:03$/);
    const waits = nextAiringWords(weather, zone, new Date(waiting.now), "en");
    expect(waits.tone).toBe("neutral");
    expect(waits.title).toMatch(/^The next airing waits for its bulletin, which has to be in by \d\d:43$/);
    expect(waits.said).toBe("No bulletin has come in yet. Unless one arrives, nothing plays: the moment is skipped.");
    expect(chosenFeed(waiting.feeds, undefined)?.name).toBe("News");

    // Ten to: the deadline has passed, and the watch says so at its next look at the feeds.
    app.advance(untilMinute(app.now().getTime(), 50));
    await lookAtFeeds(app);
    const late = await readBulletins(owner, ...at(dune.id));
    const lateWeather = secondOf(late.feeds);
    if (!lateWeather.next) throw new Error("the weather airs next hour");
    expect(feedLight(lateWeather, "en")).toEqual({ tone: "warning", word: "Late" });
    expect(lateWeather.alerts).toEqual([
      { kind: "late", airsAt: lateWeather.next.airsAt, deadline: lateWeather.next.deadline, plays: "nothing" },
    ]);
    const isLate = nextAiringWords(lateWeather, zone, new Date(late.now), "en");
    expect(isLate.tone).toBe("warning");
    expect(isLate.title).toMatch(/^The next airing has no fresh bulletin, and one had to be in by \d\d:43$/);
    expect(isLate.said).toBe("No bulletin has come in. Unless one arrives, nothing plays: the moment is skipped.");
    // The page opens on what needs someone.
    expect(chosenFeed(late.feeds, undefined)?.name).toBe("Weather");
    const about = alertsAbout((await readMonitoring(owner, ...at(dune.id))).alerts, "feed", feeds.weatherId);
    expect(about.map((alert) => [alert.code, alert.severity, alert.title])).toEqual([
      ["bulletin_late", "warning", 'No fresh bulletin for "Weather"'],
    ]);

    // Sending a bulletin in and having a source read are for who edits bulletins.
    const sendNews = (as: typeof owner, text: string, name: string) =>
      sendBulletin(as, ...at(dune.id), feeds.newsId, new Blob([text]), name);
    expect((await failure(sendNews(viewer, "audio: the news", "news.mp3"))).status).toBe(403);
    expect((await failure(readSourceNow(viewer, ...at(dune.id), feeds.weatherId))).status).toBe(403);

    // The news of noon is sent in: the newest from now on, under the name its file had.
    const noon = "audio: the news of noon";
    const sent = await sendNews(owner, noon, "nieuws 12u één.mp3");
    expect(sent).toMatchObject({
      added: true,
      edition: {
        origin: "upload",
        fileName: "nieuws 12u één.mp3",
        uploadedBy: { userId: scene.owner.userId, name: "owner" },
        bytes: new TextEncoder().encode(noon).byteLength,
      },
    });
    expect(sentWords(sent, null, "en")).toEqual({
      tone: "ok",
      said: "Uploaded. It is the feed's newest bulletin from now on.",
    });
    // The very file again is not news, whatever it is called.
    const again = await sendNews(owner, noon, "again.mp3");
    expect(again).toMatchObject({ added: false, edition: { id: sent.edition.id, fileName: "nieuws 12u één.mp3" } });
    expect(sentWords(again, null, "en").tone).toBe("neutral");
    // What holds no audio, or nothing to hear, is refused in the API's own words.
    const page = await failure(sendNews(owner, "<html><body>The news</body></html>", "news.html"));
    expect(page.code).toBe("not_a_bulletin");
    expect(sendRefusedWords(page, "en")).toBe("The file holds no audio that Tinbox can play.");
    const silent = await failure(sendNews(owner, "silence, three minutes of it", "silence.mp3"));
    expect(sendRefusedWords(silent, "en")).toBe("There is nothing to hear in the file.");
    // An empty file never leaves the screen; the API refuses one all the same.
    expect(fileProblem({ size: 0 }, "en")).toBe("This file is empty.");
    expect((await failure(sendNews(owner, "", "empty.mp3"))).status).toBe(400);

    // What came in for the news, the newest first, for anyone who sees the station.
    const cameIn = await readEditions(viewer, ...at(dune.id), feeds.newsId);
    expect(cameIn).toEqual([sent.edition, news.edition]);
    expect((await readBulletins(owner, ...at(dune.id))).feeds[0]).toMatchObject({
      edition: { id: sent.edition.id },
      next: { state: "ready", editionId: sent.edition.id },
    });
    expect(await readEditions(owner, ...at(dune.id), feeds.weatherId)).toEqual([]);

    // The weather's source does not answer, and is not asked twice in a few seconds.
    sourceGives(app, "down");
    const down = await readSourceNow(owner, ...at(dune.id), feeds.weatherId);
    expect(down).toEqual({ outcome: "failed", error: "The server could not be reached.", edition: null });
    expect(lookedWords(down, "en")).toEqual({
      tone: "error",
      said: "The source could not be fetched. The server could not be reached.",
    });
    const soon = await failure(readSourceNow(owner, ...at(dune.id), feeds.weatherId));
    expect([soon.status, soon.code]).toEqual([409, "too_soon"]);
    expect(errorWords(soon)).toBe("The source was read a moment ago. Try again in a few seconds.");
    const failed = await readBulletins(owner, ...at(dune.id));
    expect(secondOf(failed.feeds).check).toMatchObject({ outcome: "failed", failuresInRow: 1 });
    expect(checkWords(secondOf(failed.feeds).check, zone, new Date(failed.now), "en")).toMatchObject({
      trouble: "The server could not be reached.",
    });
    expect(checkWords(secondOf(failed.feeds).check, zone, new Date(failed.now), "en").last).toMatch(
      /^Last fetched at \d\d:50: it could not be fetched\.$/,
    );

    // Then the weather is there: read, measured, and good for the airing that waited for it.
    app.advance(11_000);
    sourceGives(app, "new");
    const fresh = await readSourceNow(owner, ...at(dune.id), feeds.weatherId);
    if (!fresh.edition) throw new Error("the look brought a bulletin");
    expect(fresh).toMatchObject({
      outcome: "new",
      error: null,
      edition: { origin: "fetch", fileName: "today.mp3", uploadedBy: null },
    });
    expect(lookedWords(fresh, "en")).toEqual({ tone: "ok", said: "A new bulletin came in." });
    expect(arrivedWords(fresh.edition, "en")).toBe("Fetched from the source");
    const ready = await readBulletins(owner, ...at(dune.id));
    expect(ready.feeds.map((feed) => feedLight(feed, "en").word)).toEqual(["Ready", "Ready"]);
    expect(secondOf(ready.feeds)).toMatchObject({
      edition: { id: fresh.edition.id },
      check: { outcome: "new", error: null, failuresInRow: 0 },
      next: { state: "ready", plays: "bulletin", editionId: fresh.edition.id },
      alerts: [],
    });
    expect(nextAiringWords(secondOf(ready.feeds), zone, new Date(ready.now), "en").title).toMatch(
      /^The next airing has its bulletin: the one that came in at \d\d:50$/,
    );
    expect(await readEditions(owner, ...at(dune.id), feeds.weatherId)).toEqual([fresh.edition]);

    // The same file is nothing new; a web page where the audio should be is no bulletin.
    app.advance(11_000);
    sourceGives(app, "same");
    expect(lookedWords(await readSourceNow(owner, ...at(dune.id), feeds.weatherId), "en")).toEqual({
      tone: "neutral",
      said: "Nothing new: the source still has the bulletin there is.",
    });
    app.advance(11_000);
    sourceGives(app, "page");
    const refused = await readSourceNow(owner, ...at(dune.id), feeds.weatherId);
    expect(refused.outcome).toBe("refused");
    expect(lookedWords(refused, "en")).toEqual({
      tone: "error",
      said: "What the source gave is no bulletin. The file holds no audio that Tinbox can play.",
    });
    // The bulletin there is stays the newest.
    expect(secondOf((await readBulletins(owner, ...at(dune.id))).feeds).edition?.id).toBe(fresh.edition.id);

    // A feed people send in has no source to read.
    const noSource = await failure(readSourceNow(owner, ...at(dune.id), feeds.newsId));
    expect([noSource.status, noSource.code]).toEqual([409, "no_source"]);
    expect(errorWords(noSource)).toBe("This feed has no source to read: its bulletins are sent in.");

    // The other station has no feeds, and the viewer has no such station.
    const quiet = await readBulletins(owner, ...at(polder.id));
    expect(quiet.feeds).toEqual([]);
    expect(chosenFeed(quiet.feeds, feeds.newsId)).toBeNull();
    expect((await failure(readBulletins(viewer, ...at(polder.id)))).status).toBe(404);
    expect((await failure(readEditions(owner, ...at(polder.id), feeds.newsId))).status).toBe(404);
  });

  test("what a station's ads add up to: how full the breaks of a week are, and proof of play before and after its box was off the air", async () => {
    const [dune, polder] = scene.stations;
    if (!dune || !polder) throw new Error("the scene has two stations");
    programme ??= await addProgramme(app, scene);
    const owner = browser(app, scene.owner).api;
    const seen = browser(app);
    const viewer = seen.api;
    await signIn(viewer, { email: scene.viewer.email, password: viewerPassword });
    const zone = dune.timezone;
    const today = todayAt(app.now(), zone);
    // The story starts on a Monday: its week is the same seven days on every run, its month is not.
    const monday = mondayOf(today);
    expect(monday).toBe(today);
    const at = (station: string) => [scene.orgId, station] as const;

    // How full the breaks of the week are. The night before the story began had no schedule and
    // takes its breaks from the clock; the hours planned before the second break came have one.
    const fill = await readFill(owner, ...at(dune.id), monday, 7);
    const totals = fillTotals(fill, "en");
    expect(totals).toMatchObject({
      breaks: 262,
      used: 133,
      spots: 179,
      spotTime: "1:07:45",
      free: 725,
      freeTime: "6:24:15",
      filled: "20%",
      full: false,
    });
    expect(usedWords(totals, "en")).toBe("133 hold a spot");
    expect(
      fillTypeRows(fill).map((row) => [
        row.name,
        row.breaks,
        row.used,
        row.spots,
        row.spotTime,
        row.free,
        row.freeTime,
        row.filled,
        row.full,
      ]),
    ).toEqual([
      ["After the ident", 118, 52, 71, "23:10", 401, "3:32:50", "15%", false],
      ["After the news", 144, 81, 108, "44:35", 324, "2:51:25", "25%", false],
    ]);
    expect(
      fillDayRows(fill, today, "en").map((row) => [row.day, row.today, row.breaks, row.spots, row.free, row.filled]),
    ).toEqual([
      [today, true, 46, 21, 139, "13%"],
      [dayFrom(today, 1), false, 48, 27, 141, "16%"],
      [dayFrom(today, 2), false, 48, 28, 140, "17%"],
      // A day the week plays the other clock on at night: half the breaks.
      [dayFrom(today, 3), false, 24, 16, 56, "22%"],
      [dayFrom(today, 4), false, 48, 27, 141, "16%"],
      [dayFrom(today, 5), false, 24, 30, 54, "36%"],
      [dayFrom(today, 6), false, 24, 30, 54, "36%"],
    ]);
    const hours = fillHours(fill);
    expect(hours.types.map((type) => type.name)).toEqual(["After the ident", "After the news"]);
    expect(hours.rows.map((row) => row.hour)).toEqual(Array.from({ length: 24 }, (_, hour) => hour));
    // Eight in the morning over the week: nothing after the ident yet, twelve of twenty-one after the news.
    expect(hours.rows[8]).toEqual({
      hour: 8,
      label: "08:00",
      cells: [
        { spots: 0, room: 24, share: 0, full: false },
        { spots: 12, room: 21, share: 12 / 21, full: false },
      ],
    });
    // It names no client: who only sees the station reads the same.
    expect(await readFill(viewer, ...at(dune.id), monday, 7)).toEqual(fill);
    // A station without a break has nothing to fill.
    const none = await readFill(owner, ...at(polder.id), monday, 7);
    expect(fillTotals(none, "en")).toMatchObject({ breaks: 0, spots: 0, free: 0, filled: null, full: false });
    expect([none.breakTypes, none.hours, none.byDay]).toEqual([[], [], []]);

    // Proof of play for the same week. The box played the two spots booked by hand into its
    // hour; everything else lies after its last word.
    const week = { from: monday, to: dayFrom(monday, 6) };
    const before = await readProof(owner, ...at(dune.id), week);
    expect(before.totals).toEqual({ planned: 179, aired: 2, missed: 0, unplanned: 0, pending: 177, plays: 2 });
    // Every spot planned into a break of the week is in the proof, and nothing else.
    expect(before.totals.planned).toBe(fill.totals.spots);
    expect(airedWords(before.totals, "en")).toBe("100% of what was due");
    expect(logWords(before, zone, app.now(), "en")).toBe(
      "What went on air is known up to 10:20. A spot planned after that is still to come.",
    );
    expect(proofSaid(before)).toEqual([
      ["advertiser", "Café Luna", null, "52 0 0 0 52"],
      ["campaign", "Brunch", null, "52 0 0 0 52"],
      ["spot", "Brunch at Luna", "CP4", "52 0 0 0 52"],
      ["advertiser", "Clearview Opticians", null, "12 0 0 0 12"],
      ["campaign", "Two for one", null, "12 0 0 0 12"],
      ["spot", "Two for one", "CP5", "12 0 0 0 12"],
      ["advertiser", "Crumb and Crust", null, "19 1 0 0 18"],
      ["campaign", "Fresh every morning", null, "18 0 0 0 18"],
      ["spot", "Bakery spring", "CP1", "18 0 0 0 18"],
      // Booked by hand into the hour the box played, outside any campaign.
      ["campaign", "Outside a campaign", null, "1 1 0 0 0"],
      ["spot", "Bakery spring", "CP1", "1 1 0 0 0"],
      ["advertiser", "Spoke and Saddle", null, "20 0 0 0 20"],
      ["campaign", "Weekend rides", null, "6 0 0 0 6"],
      ["spot", "Winter service", "CP3", "6 0 0 0 6"],
      ["campaign", "Winter service", null, "14 0 0 0 14"],
      ["spot", "Winter service", "CP3", "14 0 0 0 14"],
      ["advertiser", "Wheelhouse Cycles", null, "75 1 0 0 74"],
      ["campaign", "Open day", null, "74 0 0 0 74"],
      ["spot", "Bike shop open day", "CP2", "74 0 0 0 74"],
      ["campaign", "Outside a campaign", null, "1 1 0 0 0"],
      ["spot", "Bike shop open day", "CP2", "1 1 0 0 0"],
      // The station's own promo, placed by hand: nobody's.
      ["advertiser", "Spots of no advertiser", null, "1 0 0 0 1"],
      ["campaign", "Outside a campaign", null, "1 0 0 0 1"],
      ["spot", "Radio Dune in your pocket", null, "1 0 0 0 1"],
    ]);

    // The box is off the air for the hour that follows and plays again after it: the two spots
    // of that hour are missed, and nothing else changes.
    await boxPlaysAfterAnOutage(app, scene, programme);
    const after = await readProof(owner, ...at(dune.id), week);
    expect(after.totals).toEqual({ planned: 179, aired: 2, missed: 2, unplanned: 0, pending: 175, plays: 2 });
    expect(airedWords(after.totals, "en")).toBe("50% of what was due");
    expect(logWords(after, zone, app.now(), "en")).toBe(
      "What went on air is known up to 12:10. A spot planned after that is still to come.",
    );
    expect(proofSaid(after).filter(([, , , counts]) => counts?.split(" ")[2] !== "0")).toEqual([
      ["advertiser", "Café Luna", null, "52 0 1 0 51"],
      ["campaign", "Brunch", null, "52 0 1 0 51"],
      ["spot", "Brunch at Luna", "CP4", "52 0 1 0 51"],
      ["advertiser", "Wheelhouse Cycles", null, "75 1 1 0 73"],
      ["campaign", "Open day", null, "74 0 1 0 73"],
      ["spot", "Bike shop open day", "CP2", "74 0 1 0 73"],
    ]);

    // One client's spots alone, and the same as a file for a spreadsheet: a line for every spot.
    const luna = after.advertisers.find((one) => one.name === "Café Luna")?.advertiserId ?? undefined;
    if (luna === undefined) throw new Error("the proof names Café Luna");
    const ofOne = await readProof(owner, ...at(dune.id), { ...week, advertiserId: luna });
    expect(ofOne.totals).toEqual({ planned: 52, aired: 0, missed: 1, unplanned: 0, pending: 51, plays: 0 });
    expect(proofSaid(ofOne).map(([level, name]) => [level, name])).toEqual([
      ["advertiser", "Café Luna"],
      ["campaign", "Brunch"],
      ["spot", "Brunch at Luna"],
    ]);
    const file = await app.app.request(proofFileAddress(...at(dune.id), { ...week, advertiserId: luna }), {
      headers: { cookie: scene.owner.cookie },
    });
    expect([file.status, file.headers.get("content-type")]).toEqual([200, "text/csv; charset=utf-8"]);
    expect(file.headers.get("content-disposition")).toBe(
      `attachment; filename="proof-of-play-${week.from}-${week.to}.csv"`,
    );
    const lines = (await file.text()).split("\r\n");
    expect(lines).toHaveLength(54);
    expect(lines[0]).toEndWith(
      '"Day","Hour","State","Advertiser","Campaign","Spot","Code","On air at","Seconds on air"',
    );
    expect(lines.filter((line) => line.includes('"missed"'))).toEqual([
      `"${today}",11,"missed","Café Luna","Brunch","Brunch at Luna","CP4",,`,
    ]);
    expect(lines.filter((line) => line.includes('"pending"'))).toHaveLength(51);

    // The month the page asks for holds the same day: whatever its length, what aired and what
    // was missed today is in it.
    const month = monthOf(today);
    expect(monthAsked(undefined, today)).toBe(month);
    const ofMonth = await readProof(owner, ...at(dune.id), monthDays(month));
    expect([ofMonth.from, ofMonth.to]).toEqual([`${month}-01`, monthDays(month).to]);
    expect(ofMonth.totals).toMatchObject({ aired: 2, missed: 2, unplanned: 0, plays: 2 });
    expect(ofMonth.totals.planned).toBe(4 + ofMonth.totals.pending);
    // The month before the story began has nothing.
    const earlier = await readProof(owner, ...at(dune.id), monthDays(monthFrom(month, -1)));
    expect(proofRows(earlier, "en")).toEqual([]);
    expect(earlier.totals.planned + earlier.totals.plays).toBe(0);

    // It names the clients: not for who only sees the station, and the file neither.
    expect((await failure(readProof(viewer, ...at(dune.id), week))).status).toBe(403);
    const refused = await app.app.request(proofFileAddress(...at(dune.id), week), {
      headers: { cookie: seen.cookies() ?? "" },
    });
    expect(refused.status).toBe(403);
  });

  test("the play log after the box was off the air: where it has nothing, hour by hour", async () => {
    const [dune] = scene.stations;
    if (!dune) throw new Error("the scene has a station");
    if (programme === null) throw new Error("the box has played an hour");
    const owner = browser(app, scene.owner).api;
    const second = 1000;
    const minute = 60 * second;
    const hour = 60 * minute;
    const zone = dune.timezone;
    const { hourStartsAt } = programme;
    const now = app.now();
    const time = (intoHourMs: number): string => wallClock(new Date(hourStartsAt + intoHourMs), zone).time;

    const log = await readLog(owner, scene.orgId, dune.id, todayAt(now, zone));
    // The last clip the box reported before it fell silent ended at 24:40; it played again two hours on.
    const gaps = gapsOf(log.plays);
    const back = 2 * hour + 10 * minute + 30 * second;
    expect(gaps).toEqual([{ from: hourStartsAt + 24 * minute + 40 * second, to: hourStartsAt + back }]);
    expect(daySaid(log.plays, gaps)).toEqual(["12 plays", "6 songs", "2 spots", "1 bulletin", "1 gap"]);

    const hours = startedHours(logHours(log), now.getTime());
    const [first, silent, last] = hours.slice(-3);
    if (first === undefined || silent === undefined || last === undefined) throw new Error("the day has three hours");
    expect(chosenLogHour(hours, undefined, now.getTime())).toBe(last);
    expect([first, silent, last].map((one) => hourSaid(one))).toEqual(["11 plays", "Nothing", "1 play"]);
    const nothing = `Nothing is in the log from ${time(24 * minute + 40 * second)} to ${time(back)} (1:45:50).`;
    expect([first, silent, last].map((one) => logNotes(one, gaps, zone))).toEqual([[nothing], [nothing], [nothing]]);
    const said = (one: typeof last) =>
      logRows(one, gaps).map((row) => (row.kind === "gap" ? "nothing" : playTitle(row.play)));
    expect(said(first).slice(-2)).toEqual(["Harbour Wall", "nothing"]);
    expect(said(silent)).toEqual(["nothing"]);
    // What the box played when it was back is a song of its emergency list, which names no entry of the plan.
    expect(said(last)).toEqual(["nothing", "Ferris Wheel Summer"]);
    expect(logParts(log.plays, silent)).toEqual([]);
    expect(logParts(log.plays, last)).toEqual([
      { from: (10 * minute + 30 * second) / hour, to: 12 / 60, type: "music" },
    ]);
  });

  test("how a station sounded after its box was off the air: the gap, what did not start and the bulletin that is missing", async () => {
    const [dune] = scene.stations;
    if (!dune) throw new Error("the scene has a station");
    if (programme === null) throw new Error("the box has played an hour");
    const owner = browser(app, scene.owner).api;
    const zone = dune.timezone;
    const now = app.now();
    const today = todayAt(now, zone);
    const second = 1000;
    const minute = 60 * second;
    const hour = 60 * minute;
    const { hourStartsAt } = programme;
    const at = (intoHourMs: number): string => new Date(hourStartsAt + intoHourMs).toISOString();
    const time = (intoHourMs: number): string => wallClock(new Date(hourStartsAt + intoHourMs), zone).time;

    const report = await readQuality(owner, scene.orgId, dune.id, periodFrom(today, 7), 7);
    // The box fell silent at 24:40 and played again two hours on, a song of ninety seconds.
    const back = 2 * hour + 10 * minute + 30 * second;
    const span = { from: at(0), to: at(2 * hour + 12 * minute) };
    expect([report.log, report.covered, report.more]).toEqual([span, span, false]);
    expect(report.gaps).toEqual([{ from: at(24 * minute + 40 * second), to: at(back) }]);
    // The log now reaches over two whole hours, so their plan is held against it: of the hour
    // the box fell silent in, the ident on the half hour; of the hour after, everything with a
    // time of its own and both bulletins.
    expect(report.totals).toEqual({
      coveredMs: 2 * hour + 12 * minute,
      gaps: 1,
      gapMs: hour + 45 * minute + 50 * second,
      emergencies: 0,
      emergencyMs: 0,
      bulletins: 1,
      stale: 0,
      fallbacks: 0,
      missing: 2,
      starts: 4,
      late: 0,
      notStarted: 3,
      broken: 0,
    });
    expect(report.starts.map((start) => [start.title, start.start, start.plannedAt, start.startedAt])).toEqual([
      ["Station ident", "fixed", at(30 * minute), null],
      ["Time signal", "fixed", at(hour), null],
      ["Station ident", "fixed", at(hour + 30 * minute), null],
    ]);
    expect(report.bulletins.map((bulletin) => [bulletin.what, bulletin.feed, bulletin.instead])).toEqual([
      ["missing", "News", null],
      ["missing", "Weather", null],
    ]);
    // What the box played when it was back is a clip that names no entry: no stretch of the emergency list.
    expect([report.emergencies, report.broken]).toEqual([[], []]);

    expect(toLookAt(report.totals)).toBe(6);
    expect(verdictOf(report.totals)).toEqual({
      tone: "warning",
      title: "6 things to look at in these days",
      text: "1 gap in the log (1:45:50 without a play), 2 bulletins missing and 3 timed starts that did not come.",
    });
    expect(
      qualityFigures(report.totals, report.days).map((figure) => [figure.label, figure.value, figure.note]),
    ).toEqual([
      ["In the log", "2 h 12 min", "of 7 days"],
      ["Gaps", "1", "1:45:50 without a play"],
      ["Emergency list", "0", "never on air"],
      ["Bulletins", "3", "2 missing"],
      ["Timed starts", "4", "3 did not come"],
      ["Broken files", "0", "none broke on air"],
    ]);
    const dayName = wallClock(new Date(hourStartsAt), zone).day;
    expect(qualityDayRows(report, today).at(-1)).toEqual({
      day: today,
      name: dayName,
      today: true,
      standing: "look",
      logged: "2 h 12 min",
      gaps: "1 gap · 1:45:50",
      emergencies: null,
      bulletins: "2 missing",
      starts: "3 did not come",
      broken: null,
    });

    // Everything that happened, the newest first, each with the way to its hour of the log.
    const events = qualityEvents(report);
    expect(events.map((event) => [event.badge.word, event.said])).toEqual([
      ["Did not start", didNotStart("Station ident")],
      ["Missing", isMissing("Weather")],
      ["Missing", isMissing("News")],
      ["Did not start", didNotStart("Time signal")],
      ["Did not start", didNotStart("Station ident")],
      ["Gap", `Nothing in the log until ${time(back)} (1:45:50)`],
    ]);
    expect(events.map((event) => event.day)).toEqual(Array<string>(6).fill(dayName));
    expect([events[0]?.time, events[3]?.time, events[4]?.time, events[5]?.time]).toEqual([
      time(hour + 30 * minute),
      time(hour),
      time(30 * minute),
      time(24 * minute + 40 * second),
    ]);
    const first = Number(time(0).slice(0, 2));
    expect(events.map((event) => event.log)).toEqual([
      ...Array.from({ length: 4 }, () => ({ day: today, hour: String(first + 1) })),
      ...Array.from({ length: 2 }, () => ({ day: today, hour: String(first) })),
    ]);
    expect(listedWords(report, events.length)).toBeNull();
  });

  test("who changed what: a station's trail for its admins, the whole organisation's for its owners, and words of its own for every change these tests made", async () => {
    const [dune, polder] = scene.stations;
    if (!dune || !polder) throw new Error("the scene has two stations");
    const owner = browser(app, scene.owner).api;

    // A station's trail, the newest change first, a page at a time: only what was changed there.
    const plain = trailAskedOf({}, true);
    const newest = await readTrail(owner, scene.orgId, dune.id, trailAsk(plain));
    expect(newest.entries).toHaveLength(TRAIL_PAGE);
    expect(newest.entries.every((entry) => entry.stationId === dune.id)).toBe(true);
    const numbers = newest.entries.map((entry) => Number(entry.id));
    expect(numbers).toEqual(numbers.toSorted((a, b) => b - a));
    expect(shownWords(newest, plain)).toBe("50 changes, the newest first");
    if (newest.next === null) throw new Error("the station's trail has more than a page");
    const older = await readTrail(owner, scene.orgId, dune.id, trailAsk({ ...plain, before: newest.next }));
    expect(Number(older.entries[0]?.id)).toBeLessThan(Math.min(...numbers));
    expect(shownWords(older, { before: newest.next })).toMatch(/^\d+ changes?, (older ones|the oldest)$/);
    // An entry's moment is the database's own, read on the station's clock.
    const [last] = newest.entries;
    if (!last) throw new Error("the trail has an entry");
    expect(trailMoment(last, dune.timezone)).toMatch(/^\w{3} \d+ \w+ \d{4} at \d\d:\d\d$/);

    // The whole organisation's, page after page: every change these tests made is said in
    // words of its own, by somebody, somewhere, and its record is read without a fault.
    const all: { entry: TrailEntry; what: string }[] = [];
    let before: string | undefined;
    for (let page = 0; page < 100; page++) {
      // oxlint-disable-next-line no-await-in-loop
      const trail = await readTrail(owner, scene.orgId, null, { limit: 200, before });
      const telling = { names: trail.names, timeZone: dune.timezone };
      for (const entry of trail.entries) {
        all.push({ entry, what: whatWords(entry, telling) });
        expect(whoWords(entry)).not.toBe("");
        expect([dune.name, polder.name, "The organisation"]).toContain(whereWords(entry, trail.names));
        const record = changesOf(entry, telling);
        for (const change of record.changes) {
          expect(change.label).not.toBe("");
          expect(`${change.was} ${change.is}`).not.toContain("undefined");
          expect(`${change.was} ${change.is}`).not.toContain("[object");
        }
      }
      if (trail.next === null) break;
      before = trail.next;
    }
    expect(all.length).toBeGreaterThan(200);
    const actions = [...new Set(all.map((one) => one.entry.action))];
    expect(actions.filter((action) => !SAID_ACTIONS.includes(action))).toEqual([]);
    expect(all.filter((one) => one.what.startsWith("Made a change")).map((one) => one.what)).toEqual([]);
    // These tests change nearly everything a person can change.
    expect(actions.length).toBeGreaterThan(55);
    // The first thing in a trail is the organisation's own making, which nobody of it did.
    const first = all.at(-1);
    expect(first?.what).toBe("Made the organisation “Radio horizon”");
    expect(first && whoWords(first.entry)).toBe("Tinbox");
    const said = new Set(all.map((one) => one.what));
    for (const what of [
      "Made the station “Radio Dune”",
      "Added the box “Studio rack”",
      "Was enrolled by a machine with its code",
      "Invited viewer@horizon.test",
      "Joined the organisation",
      "Made the clock “Daytime”",
      "Changed the week",
      "Changed the rotation rules",
      "Sent in a bulletin for the feed “News”",
      "Changed who is told about alerts",
    ]) {
      expect(said).toContain(what);
    }

    // Kept to a kind of thing, the API answers with that kind alone: each of the page's kinds.
    for (const kind of TRAIL_KINDS) {
      const asked = trailAskedOf({ of: "organisation", kind: kind.id }, true);
      expect(asked.kind).toBe(kind.id);
      // oxlint-disable-next-line no-await-in-loop
      const kept = await readTrail(owner, scene.orgId, null, trailAsk(asked));
      expect(kept.entries.filter((entry) => !kind.types.includes(entry.entityType))).toEqual([]);
      // What the stations share has no station; what is a station's always has one.
      expect(kept.entries.every((entry) => (entry.stationId === null) === kind.shared)).toBe(true);
      expect(kept.entries.length).toBeGreaterThan(0);
    }
    // Every kind of thing the trail holds belongs to one of the page's kinds.
    const known = new Set(TRAIL_KINDS.flatMap((kind) => kind.types));
    expect([...new Set(all.map((one) => one.entry.entityType))].filter((type) => !known.has(type))).toEqual([]);

    // One thing alone, and one person's part in it: the box on air, which enrolled itself.
    const ofBox = trailAskedOf({ thing: scene.boxId }, true);
    const box = await readTrail(owner, scene.orgId, dune.id, trailAsk(ofBox));
    expect(box.entries.every((entry) => entry.entityId === scene.boxId)).toBe(true);
    expect(keptWords(ofBox, box)).toBe("Only the changes to “Studio rack”.");
    const byBox = trailAskedOf({ thing: scene.boxId, by: scene.boxId }, true);
    const itself = await readTrail(owner, scene.orgId, dune.id, trailAsk(byBox));
    expect(itself.entries.map((entry) => entry.action)).toEqual(["box.enrol"]);
    expect(keptWords(byBox, itself)).toBe(
      "Only the changes to “Studio rack”, and of those what The box “Studio rack” did.",
    );

    // Whose it is: a station's admin reads its trail and no other; the organisation's is its
    // owners'. Who only sees the station reads neither.
    const ada = await app.newMember(scene, "ada@horizon.test", [{ stationId: dune.id, role: "admin" }]);
    const admin = browser(app, ada).api;
    const home = await readOrg(admin, scene.orgId);
    expect(home.permissions).not.toContain("org.manage");
    expect(home.stations.find((station) => station.id === dune.id)?.permissions).toContain("audit.view");
    const hers = await readTrail(admin, scene.orgId, dune.id, trailAsk(trailAskedOf({ of: "organisation" }, false)));
    expect(hers.entries).toHaveLength(TRAIL_PAGE);
    expect(hers.entries.every((entry) => entry.stationId === dune.id)).toBe(true);
    expect((await failure(readTrail(admin, scene.orgId, null, trailAsk(plain)))).status).toBe(403);
    expect((await failure(readTrail(admin, scene.orgId, polder.id, trailAsk(plain)))).status).toBe(404);
    const viewer = browser(app).api;
    await signIn(viewer, { email: scene.viewer.email, password: viewerPassword });
    expect((await failure(readTrail(viewer, scene.orgId, dune.id, trailAsk(plain)))).status).toBe(403);
    expect((await failure(readTrail(viewer, scene.orgId, null, trailAsk(plain)))).status).toBe(403);
    expect((await failure(readTrail(browser(app).api, scene.orgId, dune.id, trailAsk(plain)))).status).toBe(401);
  });

  test("nothing became a 500", () => {
    expect(app.errors).toEqual([]);
  });
});
