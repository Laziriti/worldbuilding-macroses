import { copyEntry } from "./adventure-plan.mjs";
import { t } from "../core/i18n.mjs";

export const msg = (key, data) => t("unpack_" + key, data);

export function writable(pack, type, owner) {
  return pack?.documentName === type && pack.visible && !pack.locked && pack.getUserLevel() === owner;
}

export async function checkTargets(plan, { packs, owner, adventure, destinations, labels }) {
  const jobs = [];
  for (const group of plan.plans) {
    const { type, rows, folders } = group;
    const id = destinations.get(type);
    const metadata = {
      type, label: adventure.name + " — " + labels.get(type),
      name: ("wbm-" + adventure.id + "-" + type).toLowerCase()
    };
    const pack = id ? packs.get(id) : null;
    if (!id && packs.has("world." + metadata.name)) {
      throw new Error(msg("exists", { pack: "world." + metadata.name }));
    }
    if (id) {
      if (!writable(pack, type, owner)) throw new Error(msg("readonly", { pack: id }));
      const index = await pack.getIndex();
      const conflicts = rows.filter(row => index.has(row.source._id)).map(row => row.source._id);
      for (const key of folders.keys()) if (pack.folders.has(key)) conflicts.push(key);
      if (conflicts.length) throw new Error(msg("conflict", {
        pack: id, count: conflicts.length, ids: conflicts.slice(0, 5).join(", ")
      }));
    }
    jobs.push({ ...group, pack, metadata });
  }
  return jobs;
}

export async function writeAdventure(jobs, context) {
  const { adventure, Folder, createPack, owner, progress, running } = context;
  const targets = new Map();
  let folder, done = 0;
  const check = () => {
    if (!running()) throw new Error(msg("stopped"));
  };
  // Resolve actual pack identifiers before rewriting any cross-pack UUID.
  for (const job of jobs) {
    check();
    if (!job.pack) {
      folder ??= await Folder.create({ type: "Compendium", name: adventure.name }, { renderSheet: false });
      if (!folder?.id) throw new Error(msg("folderError"));
      check();
      job.pack = await createPack(job.metadata);
      await job.pack.setFolder(folder.id);
    }
    for (const row of job.rows) targets.set(row.key, job.pack.getUuid(row.source._id));
  }
  for (const { type, rows, folders, pack } of jobs) {
    const options = { pack: pack.collection, keepId: true, keepEmbeddedIds: true, renderSheet: false };
    async function batch(entries, isFolder) {
      const cls = isFolder ? Folder : pack.documentClass;
      for (let i = 0; i < entries.length; i += 50) {
        check();
        if (!writable(pack, type, owner)) throw new Error(msg("readonly", { pack: pack.collection }));
        const data = entries.slice(i, i + 50).map(entry => isFolder
          ? structuredClone(entry.data) : copyEntry(entry, folders, targets));
        const ids = data.map(d => d._id);
        const collection = isFolder ? pack.folders : pack.index;
        const conflict = ids.find(id => collection.has(id));
        if (conflict) throw new Error(msg("conflict", { pack: pack.collection, count: 1, ids: conflict }));
        const results = await cls.createDocuments(data, { ...options });
        const actual = new Set(results.map(doc => doc.id));
        if (!isFolder) {
          for (const id of ids) {
            if (!actual.has(id)) continue;
            done++;
            context.confirmed?.add(type + "." + id);
          }
        }
        progress(done, pack.collection);
        const failed = ids.filter(id => !actual.has(id));
        if (failed.length) throw new Error(msg("incomplete", { pack: pack.collection, ids: failed.join(", ") }));
      }
    }
    const levels = Map.groupBy(folders.values(), entry => entry.depth);
    for (const depth of [...levels.keys()].sort((a, b) => a - b)) await batch(levels.get(depth), true);
    await batch(rows, false);
  }
  return done;
}

export function adventureReport(adventure, jobs, plan, combats, confirmed) {
  return {
    adventure: adventure.uuid, name: adventure.name, skippedCombats: combats,
    missing: [...plan.missing], adjustedFolders: plan.adjusted,
    entries: jobs.flatMap(({ rows, pack }) => rows.map(row => ({
      source: row.key, name: row.source.name,
      destination: pack?.getUuid(row.source._id) ?? null,
      confirmed: confirmed.has(row.key),
      dependencies: [...row.links], worldReferences: [...row.world]
    })))
  };
}
