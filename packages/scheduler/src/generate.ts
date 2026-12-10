import {
  HOUR_MS,
  type ClockElement,
  type GenerateInput,
  type HourRequest,
  type LibraryItem,
  type PlannedEntry,
  type PlannedHour,
  type Rule,
  type Rules,
  type Start,
  type Warning,
  type Why,
} from "./model.ts";
import { poolKey, treeOf } from "./pools.ts";
import { createRng, hash32 } from "./rng.ts";

/**
 * Fills hours from their clocks.
 *
 * Rotation: a slot plays the item of its categories that has rested longest and breaks no rule,
 * so every item of a category comes round before any repeats. When every candidate breaks a rule,
 * the one that breaks the mildest rule plays, and the hour says so.
 *
 * Time: elements follow each other from the start of the hour. An element that would start after
 * the hour is full, or after a fixed or soft element has taken over, becomes a reserve entry. Only
 * entries that are expected to play count as plays, so an item never loses its turn to a slot that
 * does not air.
 *
 * Fit: close to a fixed or soft start, or to the end of an hour that ends with a cut, the length
 * of a pick matters: one that starts seconds before the start is cut after seconds. There the
 * pick is the longest rested in the first tenth of the rotation whose length loses the least
 * (`fitCost`), and its `Why` says so (`fitted`). Everywhere else the rotation alone decides.
 */
export function generate(input: GenerateInput): PlannedHour[] {
  const state = createState(input);
  const planned: PlannedHour[] = [];
  let carry = Math.max(0, input.carryInMs);
  let previousEnd: number | null = null;
  for (const hour of input.hours) {
    // What runs over is only known for the hour that follows directly.
    if (previousEnd !== null && hour.startsAt !== previousEnd) carry = 0;
    const done = planHour(hour, carry, state, input.rules, input.seed);
    planned.push(done);
    carry = done.carryOutMs;
    previousEnd = hour.startsAt + HOUR_MS;
  }
  return planned;
}

/** The items a set of categories draws from, longest rested first. */
interface Pool {
  order: string[];
  /** How long a short and a long item of the pool are (one in ten is shorter, one in ten longer). */
  shortMs: number;
  longMs: number;
  /** How long its longest item is. */
  maxMs: number;
}

interface State {
  items: ReadonlyMap<string, LibraryItem>;
  /** A category's own id and the ids of every category below it. */
  tree: ReadonlyMap<string, readonly string[]>;
  inCategory: ReadonlyMap<string, readonly string[]>;
  lastPlayed: Map<string, number>;
  /** When each item last stood in reserve, so the same one is not the reserve of every hour. */
  reservedAt: Map<string, number>;
  pools: Map<string, Pool>;
  poolsOf: Map<string, Pool[]>;
  artistPlays: Map<string, number[]>;
  titlePlays: Map<string, number[]>;
  tieSeed: number;
}

const push = <K, V>(map: Map<K, V[]>, key: K, value: V): void => {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
};

function createState(input: GenerateInput): State {
  const items = new Map<string, LibraryItem>();
  const inCategory = new Map<string, string[]>();
  for (const item of input.library.items) {
    if (items.has(item.id)) continue;
    items.set(item.id, item);
    for (const categoryId of item.categoryIds) push(inCategory, categoryId, item.id);
  }
  const state: State = {
    items,
    tree: treeOf(input.library.categories),
    inCategory,
    lastPlayed: new Map(input.lastPlayed),
    reservedAt: new Map(),
    pools: new Map(),
    poolsOf: new Map(),
    artistPlays: new Map(),
    titlePlays: new Map(),
    tieSeed: input.seed,
  };
  for (const play of input.around) {
    const item = items.get(play.itemId);
    if (item) notePlay(state, item, play.at);
  }
  return state;
}

/** Separation is a rule for music: a jingle package has one "artist" and plays all day. */
function notePlay(state: State, item: LibraryItem, at: number): void {
  if (item.kind !== "song") return;
  for (const artistId of item.artistIds) push(state.artistPlays, artistId, at);
  push(state.titlePlays, item.titleKey, at);
}

/** Whether the categories, with everything below them, hold any item at all. */
function anyIn(state: State, categoryIds: readonly string[]): boolean {
  return categoryIds.some((categoryId) =>
    (state.tree.get(categoryId) ?? [categoryId]).some((member) => (state.inCategory.get(member)?.length ?? 0) > 0),
  );
}

function poolFor(state: State, categoryIds: readonly string[]): Pool {
  const key = poolKey(categoryIds);
  const known = state.pools.get(key);
  if (known) return known;
  const ids = new Set<string>();
  for (const categoryId of categoryIds) {
    for (const member of state.tree.get(categoryId) ?? [categoryId]) {
      for (const itemId of state.inCategory.get(member) ?? []) ids.add(itemId);
    }
  }
  // Never played comes first. Items that tie are ordered by the seed, not by their ids.
  const rank = (itemId: string): number => state.lastPlayed.get(itemId) ?? Number.NEGATIVE_INFINITY;
  const tie = (itemId: string): number => hash32(`${state.tieSeed}:${itemId}`);
  const order = [...ids].toSorted((a, b) => rank(a) - rank(b) || tie(a) - tie(b) || (a < b ? -1 : 1));
  const lengths = order.map((itemId) => state.items.get(itemId)?.durationMs ?? 0).toSorted((a, b) => a - b);
  const lengthAt = (share: number): number => lengths[Math.round(share * (lengths.length - 1))] ?? 0;
  const pool: Pool = { order, shortMs: lengthAt(0.1), longMs: lengthAt(0.9), maxMs: lengthAt(1) };
  state.pools.set(key, pool);
  for (const itemId of order) push(state.poolsOf, itemId, pool);
  return pool;
}

/** Records a play that is expected to air: the item goes to the back of every rotation it is in. */
function commitPlay(state: State, item: LibraryItem, at: number): void {
  state.lastPlayed.set(item.id, at);
  notePlay(state, item, at);
  for (const pool of state.poolsOf.get(item.id) ?? []) {
    const index = pool.order.indexOf(item.id);
    if (index === -1) continue;
    pool.order.splice(index, 1);
    // Hours are generated in time order, so the new play is the latest; walk back in case not.
    let place = pool.order.length;
    while (place > 0 && (state.lastPlayed.get(pool.order[place - 1] ?? "") ?? Number.NEGATIVE_INFINITY) > at) place--;
    pool.order.splice(place, 0, item.id);
  }
}

const SEVERITY: Record<Rule, number> = { title_separation: 1, artist_separation: 2, day_part: 4, same_hour: 8 };
const BY_SEVERITY: readonly Rule[] = ["same_hour", "day_part", "artist_separation", "title_separation"];

const rulesIn = (mask: number): Rule[] => BY_SEVERITY.filter((rule) => (mask & SEVERITY[rule]) !== 0);

const within = (times: readonly number[] | undefined, at: number, distance: number): boolean =>
  times !== undefined && times.some((time) => Math.abs(time - at) < distance);

interface Moment {
  at: number;
  weekHour: number;
  inHour: ReadonlySet<string>;
}

/** The rules an item would break at this moment, as a sum of severities; 0 when it breaks none. */
function brokenBy(state: State, rules: Rules, item: LibraryItem, moment: Moment): number {
  let mask = 0;
  if (moment.inHour.has(item.id)) mask |= SEVERITY.same_hour;
  if (rules.enforceDayParts && item.hours !== null && item.hours.charAt(moment.weekHour) !== "1") {
    mask |= SEVERITY.day_part;
  }
  if (item.kind === "song") {
    if (
      rules.artistSeparationMs > 0 &&
      item.artistIds.some((artistId) => within(state.artistPlays.get(artistId), moment.at, rules.artistSeparationMs))
    ) {
      mask |= SEVERITY.artist_separation;
    }
    if (
      rules.titleSeparationMs > 0 &&
      within(state.titlePlays.get(item.titleKey), moment.at, rules.titleSeparationMs)
    ) {
      mask |= SEVERITY.title_separation;
    }
  }
  return mask;
}

const LISTED = 5;
const NEXT_IN_LINE = 3;
const RESERVE_REST_MS = 24 * HOUR_MS;

/** What a pick should fit into: the time left before something takes over. */
export interface Fit {
  /** How long the pick may be to end where the next fixed or soft start, or the hour's end, takes over. */
  targetMs: number;
  /** No other pick follows before that start: what this one leaves open stays open. */
  last: boolean;
}

/** Losing this much to a start is not worth leaving the rotation for: it falls in a song's last notes. */
const FIT_TOLERANCE_MS = 10_000;
/**
 * How far down the rotation a pick may come from for its length: this share of the pool (or the
 * station's own spread, when that is wider), and never more than this many. On a made-up
 * library of 200 to 1,000 songs a tenth brings what the last song of an hour loses from about
 * 110 seconds to under 10, and every song still plays as often as the next.
 */
const FIT_SHARE = 0.1;
const FIT_MOST = 60;

/**
 * What a pick of this length costs in air time when `fit.targetMs` is left before the next start.
 * One that reaches the start loses what goes past it. A shorter one leaves time for a later pick:
 * nothing is lost as long as an item of ordinary length (`shortMs` to `longMs`) still fits there,
 * or two of them; where only part of one fits, that one loses its end. After the last pick, what
 * is left stays open.
 */
export function fitCost(durationMs: number, fit: Fit, shortMs: number, longMs: number): number {
  const left = fit.targetMs - durationMs;
  if (left <= 0) return durationMs - fit.targetMs;
  if (fit.last) return left;
  if (left < shortMs) return shortMs - left;
  if (left > longMs && left < 2 * shortMs) return 2 * shortMs - left;
  return 0;
}

interface Choice {
  item: LibraryItem;
  why: Why;
}

/**
 * Picks for a slot. A real pick walks the rotation from the longest rested. A reserve pick starts
 * a third of the way in: an item that is neither due for its turn nor just played. With a `fit`,
 * the pick is checked against the time that is left: see `fitCost`.
 */
function choose(
  state: State,
  rules: Rules,
  pool: Pool,
  moment: Moment,
  reserve: boolean,
  random: () => number,
  fit: Fit | null,
): Choice | null {
  const size = pool.order.length;
  if (size === 0) return null;
  const from = reserve ? Math.floor(size / 3) : 0;
  const wanted = reserve ? 1 : Math.max(1, Math.round((size * rules.rotationSpreadPct) / 100));
  // Far from the next start no length loses anything: two of the longest and a short one still fit.
  const near = !reserve && fit !== null && fit.targetMs < 2 * pool.maxMs + pool.shortMs ? fit : null;
  /** How many of the rotation's first a pick may come from for its length: the spread's own share at least. */
  const fitFrom = near === null ? 0 : Math.max(wanted, Math.min(FIT_MOST, Math.ceil(size * FIT_SHARE)));
  const looked = Math.max(wanted + NEXT_IN_LINE, fitFrom);
  const passing: { item: LibraryItem; rank: number }[] = [];
  const passedOver: { itemId: string; rule: Rule }[] = [];
  let passedOverMore = 0;
  let mildest: { item: LibraryItem; rank: number; mask: number } | null = null;

  for (let step = 0; step < size && passing.length < looked; step++) {
    const rank = (from + step) % size;
    const item = state.items.get(pool.order[rank] ?? "");
    if (!item) continue;
    let mask = brokenBy(state, rules, item, moment);
    if (reserve && mask === 0) {
      const reserved = state.reservedAt.get(item.id);
      if (reserved !== undefined && Math.abs(moment.at - reserved) < RESERVE_REST_MS) mask = SEVERITY.title_separation;
    }
    if (mask === 0) {
      passing.push({ item, rank });
      continue;
    }
    if (mildest === null || mask < mildest.mask) mildest = { item, rank, mask };
    if (passing.length > 0) continue;
    const worst = rulesIn(mask)[0];
    if (worst === undefined) continue;
    if (passedOver.length < LISTED) passedOver.push({ itemId: item.id, rule: worst });
    else passedOverMore++;
  }

  const candidates = passing.slice(0, wanted);
  let picked = candidates[Math.floor(random() * candidates.length)];
  let fitted = false;
  if (picked && near !== null) {
    const cost = (one: { item: LibraryItem }): number => fitCost(one.item.durationMs, near, pool.shortMs, pool.longMs);
    // The rotation's own pick stays unless another loses clearly less; then the longest rested of those plays.
    const first = passing.slice(0, fitFrom);
    const fine = Math.min(...first.map(cost)) + FIT_TOLERANCE_MS;
    const better = cost(picked) > fine ? first.find((one) => cost(one) <= fine) : undefined;
    if (better) {
      picked = better;
      fitted = true;
    }
  }
  if (picked) {
    const chosen = picked;
    return {
      item: chosen.item,
      why: {
        pool: size,
        rank: chosen.rank,
        lastPlayedAt: state.lastPlayed.get(chosen.item.id) ?? null,
        broken: [],
        passedOver: reserve ? [] : passedOver,
        passedOverMore: reserve ? 0 : passedOverMore,
        nextInLine: reserve
          ? []
          : passing
              .filter((other) => other !== chosen)
              .slice(0, NEXT_IN_LINE)
              .map((other) => other.item.id),
        ...(fitted ? { fitted: true as const } : {}),
      },
    };
  }
  if (mildest === null) return null;
  return {
    item: mildest.item,
    why: {
      pool: size,
      rank: mildest.rank,
      lastPlayedAt: state.lastPlayed.get(mildest.item.id) ?? null,
      broken: rulesIn(mildest.mask),
      passedOver: [],
      passedOverMore: 0,
      nextInLine: [],
    },
  };
}

/**
 * For each element, where the next fixed or soft element after it takes over. An element that is
 * empty takes nothing over: a break without spots does not cut a song short.
 */
function takeovers(elements: readonly { start: Start }[], empty: (index: number) => boolean): number[] {
  const out: number[] = [];
  let next = HOUR_MS;
  for (let index = elements.length - 1; index >= 0; index--) {
    out[index] = next;
    const start = elements[index]?.start;
    if (start && start.kind !== "follow" && !empty(index)) next = Math.min(next, start.offsetMs);
  }
  return out;
}

/** A place in an hour: an element of its clock, or an item a person added, which follows one. */
interface Place {
  element: ClockElement;
  /** The index of the clock element; null for an added item. */
  of: number | null;
  /** The index in the request's `added`; null for a place of the clock. */
  added: number | null;
}

/** The hour's places in the order they play: its clock's, with what a person added among them. */
function placesOf(hour: HourRequest): Place[] {
  const own = hour.clock?.elements ?? [];
  const added = (hour.added ?? []).map((one, index) => ({
    index,
    itemId: one.itemId,
    after: Math.min(Math.max(one.after, -1), own.length - 1),
  }));
  const places: Place[] = [];
  for (let at = -1; at < own.length; at++) {
    const element = own[at];
    if (element !== undefined) places.push({ element, of: at, added: null });
    for (const one of added) {
      if (one.after !== at) continue;
      places.push({
        element: { kind: "item", itemId: one.itemId, start: { kind: "follow" } },
        of: null,
        added: one.index,
      });
    }
  }
  return places;
}

/** A warning about a place of the hour, said by the index of the clock's own element. */
function ofClock(warning: Warning, places: readonly Place[]): Warning[] {
  if (warning.kind === "no_clock") return [warning];
  if (warning.kind === "short") {
    if (warning.before === "hour_end") return [warning];
    const before = places[warning.before]?.of ?? null;
    return before === null ? [] : [{ ...warning, before }];
  }
  // What a person added is no place of the clock: an added item that is gone is left out, no more.
  const element = places[warning.element]?.of ?? null;
  return element === null ? [] : [{ ...warning, element }];
}

function planHour(hour: HourRequest, carryInMs: number, state: State, rules: Rules, seed: number): PlannedHour {
  const places = placesOf(hour);
  const plan = planPlaces(hour, places, carryInMs, state, rules, seed);
  return { ...plan, warnings: plan.warnings.flatMap((warning) => ofClock(warning, places)) };
}

/** Plans an hour place by place. Its warnings name a place by its index among `places`. */
function planPlaces(
  hour: HourRequest,
  places: readonly Place[],
  carryInMs: number,
  state: State,
  rules: Rules,
  seed: number,
): PlannedHour {
  const entries: PlannedEntry[] = [];
  const warnings: Warning[] = [];
  const plan: PlannedHour = {
    startsAt: hour.startsAt,
    clockId: hour.clock?.id ?? null,
    entries,
    warnings,
    carryInMs,
    carryOutMs: 0,
  };
  if (!hour.clock) {
    warnings.push({ kind: "no_clock" });
    // Without a clock an hour holds only what a person added to it.
    if (places.length === 0) return plan;
  }
  const elements = places.map((place) => place.element);
  /** The item a person holds in a place: fixed in a place of the clock, or added. */
  const pinOf = (index: number): string | undefined => {
    const place = places[index];
    if (place === undefined) return undefined;
    if (place.of !== null) return hour.pins?.get(place.of);
    return place.element.kind === "item" ? place.element.itemId : undefined;
  };
  /** A break or bulletin with no length: nothing of it plays, so it holds no place in the hour. */
  const empty = (index: number): boolean => {
    const element = elements[index];
    return (
      element !== undefined && (element.kind === "bulletin" || element.kind === "break") && element.durationMs <= 0
    );
  };
  /** An element with nothing to put in the hour: its item cannot be scheduled, or its categories hold nothing. */
  const absent = elements.map((element, index): boolean => {
    if (element.kind === "bulletin" || element.kind === "break") return false;
    const named = pinOf(index) ?? (element.kind === "item" ? element.itemId : undefined);
    if (named !== undefined && state.items.has(named)) return false;
    return element.kind !== "category" || !anyIn(state, element.categoryIds);
  });
  // Neither takes anything over: a fixed element that is not there does not cut the song on air.
  const takeover = takeovers(elements, (index) => empty(index) || absent[index] === true);
  /** How long the named item of an element is; 0 for one that is not in the library. */
  const namedMs = (index: number, itemId: string): number => state.items.get(pinOf(index) ?? itemId)?.durationMs ?? 0;
  /**
   * What a pick at this place should fit into. What follows it directly and is no pick (a jingle,
   * a break, a bulletin) is meant to play before the next start too, so its time is kept free.
   * An hour that runs over loses nothing at its end: there the rotation alone decides.
   */
  const fitAt = (index: number, at: number): Fit | null => {
    const until = takeover[index] ?? HOUR_MS;
    if (until >= HOUR_MS && hour.endsWith === "overrun") return null;
    let after = 0;
    let last = true;
    for (let next = index + 1; next < elements.length; next++) {
      const element = elements[next];
      if (element === undefined) break;
      // It plays nothing and takes nothing over.
      if (empty(next) || absent[next] === true) continue;
      if (element.start.kind !== "follow") break;
      if (element.kind === "category") {
        last = false;
        break;
      }
      after += element.kind === "item" ? namedMs(next, element.itemId) : Math.max(0, element.durationMs);
    }
    return { targetMs: until - at - after, last };
  };
  const inHour = new Set<string>();
  /** Where the next entry that plays starts. */
  let clock = carryInMs;
  /** Where the next entry would start if every entry listed played: the time of a reserve entry. */
  let listed = carryInMs;
  let anchored = 0;

  for (const [index, place] of places.entries()) {
    const element = place.element;
    const start = element.start;
    if ((element.kind === "bulletin" || element.kind === "break") && empty(index)) {
      // It keeps its entry, so that it can be filled later, and stands aside until then.
      entries.push({
        element: place.of,
        added: place.added,
        kind: element.kind,
        origin: "fixed",
        itemId: null,
        feedId: element.kind === "bulletin" ? element.feedId : null,
        breakTypeId: element.kind === "break" ? element.breakTypeId : null,
        categoryIds: null,
        start,
        offsetMs: null,
        durationMs: 0,
        reserve: true,
        why: null,
      });
      continue;
    }
    if (absent[index] === true) {
      const named = pinOf(index) ?? (element.kind === "item" ? element.itemId : undefined);
      if (named !== undefined) warnings.push({ kind: "item_unavailable", element: index, itemId: named });
      if (element.kind === "category") warnings.push({ kind: "empty_pool", element: index });
      continue;
    }
    let reserve: boolean;
    if (start.kind === "follow") {
      reserve = clock >= (takeover[index] ?? HOUR_MS);
    } else {
      // Anchors keep their order, whatever their offsets say.
      const offset = Math.min(Math.max(start.offsetMs, anchored), HOUR_MS - 1);
      anchored = offset;
      if (start.kind === "fixed") {
        if (clock < offset) warnings.push({ kind: "short", before: index, shortMs: offset - clock });
        clock = offset;
      } else if (clock < offset) {
        warnings.push({ kind: "early", element: index, earlyMs: offset - clock });
      }
      listed = clock;
      // A later fixed or soft element with the same or an earlier time takes over first.
      reserve = clock >= (takeover[index] ?? HOUR_MS);
    }
    const moment: Moment = { at: hour.startsAt + (reserve ? listed : clock), weekHour: hour.weekHour, inHour };

    let entry: PlannedEntry;
    let item: LibraryItem | null = null;
    if (element.kind === "bulletin" || element.kind === "break") {
      entry = {
        element: place.of,
        added: place.added,
        kind: element.kind,
        origin: "fixed",
        itemId: null,
        feedId: element.kind === "bulletin" ? element.feedId : null,
        breakTypeId: element.kind === "break" ? element.breakTypeId : null,
        categoryIds: null,
        start,
        offsetMs: null,
        durationMs: Math.max(0, element.durationMs),
        reserve,
        why: null,
      };
    } else {
      const pinned = pinOf(index);
      const named = pinned ?? (element.kind === "item" ? element.itemId : undefined);
      let why: Why | null = null;
      if (named !== undefined) {
        item = state.items.get(named) ?? null;
        if (!item) warnings.push({ kind: "item_unavailable", element: index, itemId: named });
      }
      if (!item && element.kind === "category") {
        // By the clock's own index, so that what a person added moves no pick's dice.
        const random = createRng(hash32(`${seed}:${hour.startsAt}:${place.of ?? index}`));
        const fit = reserve ? null : fitAt(index, clock);
        const choice = choose(state, rules, poolFor(state, element.categoryIds), moment, reserve, random, fit);
        if (!choice) {
          warnings.push({ kind: "empty_pool", element: index });
          continue;
        }
        item = choice.item;
        why = choice.why;
        if (!reserve && why.broken.length > 0) {
          warnings.push({ kind: "rule_broken", element: index, rules: why.broken });
        }
      }
      if (!item) continue;
      entry = {
        element: place.of,
        added: place.added,
        kind: "item",
        origin: why ? "category" : pinned === item.id ? "pinned" : "fixed",
        itemId: item.id,
        feedId: null,
        breakTypeId: null,
        categoryIds: element.kind === "category" ? element.categoryIds : null,
        start,
        offsetMs: null,
        durationMs: item.durationMs,
        reserve,
        why,
      };
      inHour.add(item.id);
    }

    if (reserve) {
      if (item && entry.origin === "category") state.reservedAt.set(item.id, moment.at);
      listed += entry.durationMs;
    } else {
      entry.offsetMs = clock;
      if (item) commitPlay(state, item, moment.at);
      clock += entry.durationMs;
      listed = clock;
    }
    entries.push(entry);
  }

  if (clock < HOUR_MS) warnings.push({ kind: "short", before: "hour_end", shortMs: HOUR_MS - clock });
  plan.carryOutMs = hour.endsWith === "overrun" ? Math.max(0, clock - HOUR_MS) : 0;
  return plan;
}

/**
 * Lays out an hour whose entries are known, by the same rules as generating it: after a person
 * swaps an item or a break gets its spots, the times after it and what stands in reserve follow.
 * Returns each entry's planned start (null for a reserve entry) and how far the hour runs over.
 */
export function retime(
  entries: readonly { start: Start; durationMs: number }[],
  carryInMs: number,
  endsWith: HourRequest["endsWith"],
): { offsets: (number | null)[]; carryOutMs: number } {
  const empty = (index: number): boolean => (entries[index]?.durationMs ?? 0) <= 0;
  const takeover = takeovers(entries, empty);
  const offsets: (number | null)[] = [];
  let clock = Math.max(0, carryInMs);
  let anchored = 0;
  for (const [index, entry] of entries.entries()) {
    // Nothing to play: it stands aside and moves nothing, as when the hour was generated.
    if (empty(index)) {
      offsets.push(null);
      continue;
    }
    if (entry.start.kind !== "follow") {
      const offset = Math.min(Math.max(entry.start.offsetMs, anchored), HOUR_MS - 1);
      anchored = offset;
      if (entry.start.kind === "fixed") clock = offset;
    }
    if (clock >= (takeover[index] ?? HOUR_MS)) {
      offsets.push(null);
      continue;
    }
    offsets.push(clock);
    clock += Math.max(0, entry.durationMs);
  }
  return { offsets, carryOutMs: endsWith === "overrun" ? Math.max(0, clock - HOUR_MS) : 0 };
}
