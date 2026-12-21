import { buildRewriter, header, msg, pause } from "./asset-tree.mjs";

const skip = new Set(["_id", "_stats", "ownership"]);
const unsafe = key => !key || key.includes(".") || key.startsWith("-=")
  || ["__proto__", "constructor", "prototype"].includes(key);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function transform(value, rewrite) {
  if (typeof value === "string") return rewrite(value);
  if (Array.isArray(value)) return value.map(entry => transform(entry, rewrite));
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).map(([key, child]) =>
    [key, skip.has(key) ? child : transform(child, rewrite)]));
}

function collect(value, field, rewrite, changes, warnings, uuid) {
  if (typeof value === "string" || Array.isArray(value)) {
    const after = transform(value, rewrite);
    if (!same(value, after)) changes.push({ field, before: value, after });
  } else if (value && typeof value === "object") {
    for (const [key, child] of Object.entries(value)) {
      if (skip.has(key)) continue;
      const path = field ? field + "." + key : key;
      if (unsafe(key)) {
        if (!same(child, transform(child, rewrite))) warnings.push(msg("unsafe", { uuid, path }));
      } else collect(child, path, rewrite, changes, warnings, uuid);
    }
  }
}

// Remove embedded fields from the local source copy before collecting dotted updates.
function childrenOf(doc, raw) {
  const embedded = { ...doc.constructor.metadata?.embedded };
  if (doc.documentName === "Token" && raw.delta && doc.delta?.documentName
    && !Object.values(embedded).includes("delta")) embedded.ActorDelta = "delta";
  const children = [];
  for (const [type, field] of Object.entries(embedded)) {
    if (typeof field !== "string") throw Error(msg("embedded", { type }));
    if (!Object.hasOwn(raw, field)) continue;
    const source = raw[field];
    delete raw[field];
    if (source == null || (Array.isArray(source) && !source.length)) continue;
    const direct = doc[field];
    const entries = direct?.documentName && typeof direct.update === "function"
      ? [direct] : direct?.contents ?? doc.getEmbeddedCollection?.(type)?.contents;
    if (!Array.isArray(entries) || (Array.isArray(source) && entries.length !== source.length)
      || entries.some(child => !child?.uuid || !child.update || !child.toObject)) {
      throw Error(msg("embedded", { type }));
    }
    children.push(...entries);
  }
  return children;
}

function settingValue(key) {
  const record = game.settings.storage.get("world")?.get(key);
  if (!record) throw Error(msg("settingMissing", { key }));
  const value = record._source?.value ?? record.value;
  return typeof value === "string" ? JSON.parse(value) : foundry.utils.deepClone(value);
}

const registered = key => game.settings.settings.get(key)?.scope === "world";

export async function buildPlan(oldTree, newTree, comparison, includeSettings) {
  const { rewrite, aliasConflicts } = buildRewriter(comparison.mapping);
  const plan = {
    ...header("plan"), foundryVersion: game.version, originalRoot: oldTree.root, destinationRoot: newTree.root,
    comparison, scannedDocuments: 0, tasks: [], warnings: [msg("limits")], scanErrors: []
  };
  if (aliasConflicts.length) plan.warnings.push(msg("aliases", { paths: aliasConflicts.join(", ") }));
  const liveDocuments = new Map();
  const visited = new Set();

  async function visit(doc) {
    if (!doc?.uuid || doc.pack || visited.has(doc.uuid) || doc.documentName === "Setting") return;
    visited.add(doc.uuid);
    if (++plan.scannedDocuments % 100 === 0) await pause();
    try {
      const raw = { ...doc.toObject() };
      const children = childrenOf(doc, raw);
      const changes = [];
      collect(raw, "", rewrite, changes, plan.warnings, doc.uuid);
      if (changes.length) {
        plan.tasks.push({ kind: "document", uuid: doc.uuid, documentName: doc.documentName,
          name: doc.name ?? doc.uuid, changes });
        liveDocuments.set(doc.uuid, doc);
      }
      for (const child of children) await visit(child);
    } catch (error) {
      plan.scanErrors.push({ uuid: doc.uuid, message: String(error.message ?? error) });
    }
  }

  for (const collection of game.collections.values()) {
    if (collection.documentClass?.documentName === "Setting") continue;
    for (const doc of collection.contents ?? []) if (!doc.parent) await visit(doc);
  }
  if (includeSettings) {
    for (const { key } of game.settings.storage.get("world").contents) {
      if (!registered(key)) {
        plan.warnings.push(msg("unregistered", { key }));
        continue;
      }
      try {
        const before = settingValue(key);
        const after = transform(before, rewrite);
        if (!same(before, after)) plan.tasks.push({ kind: "setting", key, name: key, before, after });
      } catch (error) {
        plan.scanErrors.push({ setting: key, message: String(error.message ?? error) });
      }
    }
  }
  return { plan, liveDocuments };
}

export function validatePlan(plan) {
  const values = entry => entry && Object.hasOwn(entry, "before") && Object.hasOwn(entry, "after");
  const invalid = () => { throw Error(msg("badPlan")); };
  if (plan.kind !== "plan" || plan.worldId !== game.world.id || !Array.isArray(plan.tasks)) invalid();
  for (const task of plan.tasks) {
    if (task?.kind === "setting") {
      if (!values(task) || typeof task.key !== "string" || task.key.indexOf(".") < 1) invalid();
    } else {
      if (task?.kind !== "document" || typeof task.uuid !== "string" || !task.uuid
        || task.uuid.startsWith("Compendium.") || !Array.isArray(task.changes)) invalid();
      for (const change of task.changes) {
        if (!values(change) || typeof change.field !== "string"
          || change.field.split(".").some(key => unsafe(key) || skip.has(key))) invalid();
      }
    }
  }
}

export async function executePlan(plan, reverse = false, liveDocuments = new Map()) {
  validatePlan(plan);
  if (!game.user?.isGM) throw Error(msg("gm"));
  if (plan.scanErrors?.length) throw Error(msg("blocked"));
  const operation = reverse ? "rollback" : "apply";
  const result = { ...header("execution-report"), operation, planCreatedAt: plan.createdAt,
    updated: [], alreadyCorrect: [], conflicts: [], errors: [] };
  const [expected, target] = reverse ? ["after", "before"] : ["before", "after"];
  for (const [index, task] of plan.tasks.entries()) {
    const label = task.kind === "setting" ? task.key : task.uuid;
    try {
      if (task.kind === "setting") {
        if (!registered(label)) throw Error(msg("unregistered", { key: label }));
        const current = settingValue(label);
        if (same(current, task[target])) result.alreadyCorrect.push(label);
        else if (!same(current, task[expected])) result.conflicts.push({ target: label, reason: msg("changed") });
        else {
          const split = label.indexOf(".");
          await game.settings.set(label.slice(0, split), label.slice(split + 1), foundry.utils.deepClone(task[target]));
          if (!same(settingValue(label), task[target])) throw Error(msg("notSaved", { fields: label }));
          result.updated.push(label);
        }
        continue;
      }
      const resolve = foundry.utils.fromUuid ?? globalThis.fromUuid;
      const doc = liveDocuments.get(label) ?? await resolve?.(label);
      if (!doc || doc.pack || doc.uuid !== label || doc.documentName === "Setting") throw Error(msg("missingDoc"));
      const raw = doc.toObject();
      const matches = (data, change, key) => same(foundry.utils.getProperty(data, change.field), change[key]);
      const pending = task.changes.filter(change => !matches(raw, change, target));
      const conflicts = pending.filter(change => !matches(raw, change, expected));
      if (!pending.length) result.alreadyCorrect.push(label);
      else if (conflicts.length) {
        result.conflicts.push({ target: label, reason: msg("changed"), fields: conflicts.map(c => c.field) });
      } else {
        await doc.update(Object.fromEntries(pending.map(c => [c.field, foundry.utils.deepClone(c[target])])));
        const saved = doc.toObject();
        const failed = task.changes.filter(change => !matches(saved, change, target));
        if (failed.length) throw Error(msg("notSaved", { fields: failed.map(c => c.field).join(", ") }));
        result.updated.push(label);
      }
    } catch (error) {
      result.errors.push({ target: label, message: String(error.message ?? error) });
      console.error("World Asset Relinker |", label, error);
    } finally {
      if ((index + 1) % 50 === 0) {
        ui.notifications.info(msg(operation) + " " + (index + 1) + "/" + plan.tasks.length);
        await pause();
      }
    }
  }
  return result;
}
