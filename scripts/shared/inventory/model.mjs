import { t } from "../core/i18n.mjs";

export const types = ["weapon", "equipment", "consumable", "tool", "loot", "container"];
export const rarities = ["common", "uncommon", "rare", "veryRare", "legendary", "artifact"];
export const coins = ["pp", "gp", "ep", "sp", "cp"];
const excluded = new Set(["spell", "feat", "class", "subclass", "background", "race", "species"]);
export const key = actor => actor.uuid && actor.uuid !== "Actor." + actor.id ? actor.uuid : actor.id;
export function quantity(item) {
  const raw = item.system?.quantity;
  return raw == null || raw === "" || !Number.isFinite(Number(raw)) ? 1 : Math.max(0, Math.floor(raw));
}
export const weight = item => quantity(item) * (Number(item.system?.weight?.value ?? item.system?.weight) || 0);
export const values = collection => Array.from(collection?.contents ?? collection?.values?.() ?? collection ?? []);

export function parentId(item) {
  const ref = item.system?.container;
  return (typeof ref === "string" ? ref : ref?.id ?? ref?._id ?? ref?.value) || null;
}

export function members(group, actors, resolve) {
  function actorOf(ref) {
    if (!ref) return;
    if (typeof ref === "string") {
      if (!ref.includes(".")) return actors.get(ref);
      try { return actorOf(resolve(ref)); } catch { return; }
    }
    if (ref.documentName === "Actor" || ref.items && ref.type) return ref;
    return actorOf(ref.actor ?? ref.uuid ?? ref.id ?? ref._id);
  }
  const result = new Map();
  for (const entry of values(group?.system?.members)) {
    const actor = actorOf(entry);
    if (actor?.items && actor.type !== "group") result.set(key(actor), actor);
  }
  return result;
}

export function tree(actor, { search = "", type = "all", sort = "type" } = {}) {
  const items = values(actor.items).filter(i => !excluded.has(i.type) &&
    (types.includes(i.type) || ["quantity", "weight", "container"].some(k => i.system?.[k] !== undefined)));
  const parents = new Map();
  // Break invalid links so every item is reachable from the root.
  for (const item of items) {
    const parent = parentId(item);
    if (!parent || actor.items.get(parent)?.type !== "container") continue;
    let id = parent;
    while (id && id !== item.id) id = parents.get(id);
    if (!id) parents.set(item.id, parent);
  }
  const counts = new Map(), visible = new Set();
  const query = search.trim().toLowerCase();
  for (const item of items) {
    const match = item.name.toLowerCase().includes(query) &&
      (type === "all" || type === item.type || type === "container" && parents.has(item.id));
    if (match) visible.add(item.id);
    for (let id = parents.get(item.id); id; id = parents.get(id)) {
      counts.set(id, (counts.get(id) ?? 0) + 1);
      if (match) visible.add(id);
    }
  }
  const rank = item => rarities.indexOf(item.system?.rarity);
  const children = new Map();
  for (const item of items.filter(i => visible.has(i.id)).sort((a, b) => {
    const diff = sort === "weight" ? weight(b) - weight(a) : sort === "rarity" ? rank(b) - rank(a)
      : sort === "type" ? a.type.localeCompare(b.type) : 0;
    return diff || a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
  })) {
    const id = parents.get(item.id);
    if (!children.has(id)) children.set(id, []);
    children.get(id).push(item);
  }
  return { children, counts, total: items.length, shown: visible.size };
}

export function branch(root) {
  const list = [root], seen = new Set([root.id]);
  if (root.type !== "container" || root.parent?.documentName !== "Actor") return list;
  const children = new Map();
  for (const item of values(root.parent.items)) {
    const id = parentId(item);
    if (!children.has(id)) children.set(id, []);
    children.get(id).push(item);
  }
  for (const item of list) {
    for (const child of children.get(item.id) ?? []) {
      if (seen.has(child.id)) continue;
      seen.add(child.id);
      list.push(child);
    }
  }
  return list;
}

function check(valid) {
  if (!valid) throw new Error(t("pi_invalid"));
}

function dataFor(item, parent, amount) {
  const { _id, folder, sort, ownership, _stats, ...data } = item.toObject();
  data.system.container = parent;
  if (data.system.quantity !== undefined) data.system.quantity = amount;
  for (const field of ["equipped", "attuned"]) {
    if (typeof data.system[field] === "boolean") data.system[field] = false;
  }
  return data;
}

function stackKey(item) {
  return JSON.stringify(dataFor(item, null, 0), (_, value) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return value;
    return Object.fromEntries(Object.keys(value).sort().filter(k => k !== "_id").map(k => [k, value[k]]));
  });
}

async function rollback(error, undo) {
  try { await undo(); }
  catch (failure) { throw new AggregateError([error, failure], t("pi_rollback")); }
  throw error;
}

export async function transferCoins(source, target, amounts) {
  check(source && target && key(source) !== key(target));
  const before = { ...source.system.currency }, after = { ...before }, received = { ...target.system.currency };
  for (const coin of coins) {
    const amount = amounts[coin] ?? 0;
    check(Number.isSafeInteger(amount) && amount >= 0 && amount <= (before[coin] ?? 0));
    if (!amount) continue;
    after[coin] -= amount;
    received[coin] = Number(received[coin] ?? 0) + amount;
  }
  check(await source.update({ "system.currency": after }));
  try { check(await target.update({ "system.currency": received })); }
  catch (error) { await rollback(error, async () => check(await source.update({ "system.currency": before }))); }
}

export async function removeItems(actor, items) {
  await actor.deleteEmbeddedDocuments("Item", items.map(i => i.id));
  check(items.every(i => !actor.items.has(i.id)));
}

export async function place(item, target, { parent = null, amount = quantity(item), copy = false, duplicate = false } = {}) {
  const source = item.parent;
  check(target && (!parent || target.items.get(parent)?.type === "container"));
  if (!copy) check(source?.items.get(item.id) === item);
  const items = branch(item);
  if (!copy && key(source) === key(target)) {
    check(!items.some(i => i.id === parent));
    if (parent !== parentId(item)) check(await item.update({ "system.container": parent }));
    return;
  }
  const original = quantity(item);
  const container = item.type === "container";
  if (!copy && !container) check(Number.isSafeInteger(amount) && amount > 0 && amount <= original);
  // Another client can edit a nested item between two awaited document writes.
  const snapshots = copy ? null : items.map(part => JSON.stringify(part.toObject()));
  let stack;
  if (!copy && !container && item.system.quantity !== undefined) {
    const signature = stackKey(item);
    stack = values(target.items).find(i => i.type === item.type && i.name === item.name &&
      i.system.quantity !== undefined && parentId(i) === parent && stackKey(i) === signature);
  }
  const created = new Map();
  const previous = stack && quantity(stack);
  if (stack) check(await stack.update({ "system.quantity": previous + amount }));
  try {
    if (!stack) {
      for (const part of items) {
        const data = dataFor(part, part === item ? parent : created.get(parentId(part)).id,
          part === item && !container ? amount : quantity(part));
        if (duplicate && part === item) data.name = t("pi_copyName", { name: part.name });
        const [result] = await target.createEmbeddedDocuments("Item", [data]);
        check(result?.id);
        created.set(part.id, result);
      }
    }
    if (copy) return;
    check(branch(item).length === items.length && items.every((part, i) =>
      source.items.get(part.id) === part && JSON.stringify(part.toObject()) === snapshots[i]));
    if (!container && amount < original) check(await item.update({ "system.quantity": original - amount }));
    else await removeItems(source, items);
  } catch (error) {
    // Preserve the destination copy if Foundry deleted only part of the source tree.
    if (!copy && items.some(i => !source.items.has(i.id))) throw new Error(t("pi_rollback"), { cause: error });
    await rollback(error, async () => {
      if (stack) check(await stack.update({ "system.quantity": previous }));
      else if (created.size) await removeItems(target, [...created.values()]);
    });
  }
}
