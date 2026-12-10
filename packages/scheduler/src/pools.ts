import type { ItemKind, Library } from "./model.ts";

/**
 * What a slot of a clock draws from: the items of its categories and of every category below
 * them. The generator rotates through it; a screen that shows a clock says how many there are
 * and how long one usually is.
 */

/** The name of the pool of a set of categories: the same set has the same pool, in any order. */
export const poolKey = (categoryIds: readonly string[]): string => categoryIds.toSorted().join(" ");

const push = <K, V>(map: Map<K, V[]>, key: K, value: V): void => {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
};

/** For each category, its own id and the ids of every category below it. */
export function treeOf(categories: Library["categories"]): Map<string, string[]> {
  const children = new Map<string, string[]>();
  for (const category of categories) {
    if (category.parentId !== null) push(children, category.parentId, category.id);
  }
  const tree = new Map<string, string[]>();
  for (const category of categories) {
    // A walk with a visited set: a loop in the data must not hang the generator.
    const seen = new Set<string>([category.id]);
    const queue = [category.id];
    for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
      for (const child of children.get(next) ?? []) {
        if (seen.has(child)) continue;
        seen.add(child);
        queue.push(child);
      }
    }
    tree.set(category.id, [...seen]);
  }
  return tree;
}

export interface PoolSize {
  /** How many items the slot may pick from. */
  items: number;
  /** How long one of them usually is: the one in the middle when they stand by length. Null for an empty pool. */
  typicalMs: number | null;
  /** What most of them are (songs in a music slot, jingles in a slot for sweepers). Null for an empty pool. */
  kind: ItemKind | null;
}

const KINDS: readonly ItemKind[] = ["song", "jingle", "spot", "promo", "other"];

/** The kind most items are of; of two that are as many, the one named first in `KINDS`. */
function commonKind(kinds: Iterable<ItemKind>): ItemKind | null {
  const counts = new Map<ItemKind, number>();
  for (const kind of kinds) counts.set(kind, (counts.get(kind) ?? 0) + 1);
  let most: ItemKind | null = null;
  for (const kind of KINDS) {
    if ((counts.get(kind) ?? 0) > (most === null ? 0 : (counts.get(most) ?? 0))) most = kind;
  }
  return most;
}

/**
 * The size of the pool of each set of categories, by `poolKey`. The library is what the
 * generator may pick from, so the numbers are of the songs that can be planned.
 */
export function poolSizes(library: Library, sets: Iterable<readonly string[]>): Map<string, PoolSize> {
  const tree = treeOf(library.categories);
  const inCategory = new Map<string, { id: string; kind: ItemKind; durationMs: number }[]>();
  const seen = new Set<string>();
  for (const item of library.items) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    for (const categoryId of item.categoryIds) push(inCategory, categoryId, item);
  }
  const sizes = new Map<string, PoolSize>();
  for (const categoryIds of sets) {
    const key = poolKey(categoryIds);
    if (sizes.has(key)) continue;
    const pool = new Map<string, { kind: ItemKind; durationMs: number }>();
    for (const categoryId of categoryIds) {
      for (const member of tree.get(categoryId) ?? [categoryId]) {
        for (const item of inCategory.get(member) ?? []) pool.set(item.id, item);
      }
    }
    const byLength = [...pool.values()].map((item) => item.durationMs).toSorted((a, b) => a - b);
    sizes.set(key, {
      items: byLength.length,
      typicalMs: byLength[Math.floor((byLength.length - 1) / 2)] ?? null,
      kind: commonKind([...pool.values()].map((item) => item.kind)),
    });
  }
  return sizes;
}
