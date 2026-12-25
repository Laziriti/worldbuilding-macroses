import { collections, collectDocuments, supported } from "../roll-table/sources.mjs";
import { scanAssets } from "../assets/world-assets.mjs";
import { adventureLinks } from "./adventure-plan.mjs";
import { writable } from "./adventure-write.mjs";
import { t } from "../core/i18n.mjs";

export function builderSource(world, doc) {
  if (!supported(doc) || doc.pack || doc.isEmbedded) return false;
  const key = doc.documentName === "Folder" ? "folders" : collections[doc.documentName];
  return world[key]?.get(doc.id) === doc;
}

export function builderPack(world, pack, owner) {
  return world.user.isGM && writable(pack, "Adventure", owner)
    && (!pack.metadata.system || pack.metadata.system === world.system.id);
}

// Match the v14 Adventure exporter. Keep a snapshot so the reviewed documents
// and the data sent to the pack are identical even if the world changes.
function snapshot(doc, pack) {
  const data = doc.toCompendium(pack, {
    clearSort: false, clearFolder: false, clearFlags: false, clearSource: false,
    clearOwnership: true, clearState: true, keepId: true
  });
  doc.constructor._clearFieldsRecursively(data, ["_stats.duplicateSource", "_stats.exportSource"]);
  return data;
}

export function buildChapter({ world, pack, sources, omit, origin }) {
  if (!sources.every(doc => builderSource(world, doc))) throw Error(t("ab_invalid"));
  const roots = collectDocuments(world, sources, true, false);
  const documents = new Map(roots.map(doc => [doc.uuid, { doc }]));
  const folders = new Map(), missing = new Set(), external = new Set(), excluded = new Map();
  const data = { folders: [] };
  const assets = [];
  for (const row of documents.values()) {
    const { doc } = row;
    const raw = snapshot(doc, pack);
    (data[collections[doc.documentName]] ??= []).push(raw);
    assets.push({ documentName: doc.documentName, name: doc.name, toObject: () => raw });
    let parent = raw.folder;
    while (parent && !folders.has(parent)) {
      const folder = world.folders.get(parent);
      if (!folder || folder.type !== doc.documentName) throw Error(t("ab_folder", { id: parent }));
      const entry = snapshot(folder, pack);
      folders.set(parent, entry);
      parent = entry.folder;
    }
    const refs = adventureLinks(raw);
    for (const key of refs.external) external.add(key);
    for (const key of refs.links) {
      if (documents.has(key)) continue;
      const [type, id] = key.split(".");
      const target = world[collections[type]]?.get(id);
      if (!target || !builderSource(world, target)) missing.add(key);
      else if (omit.has(key)) excluded.set(key, target);
      else documents.set(key, { doc: target, via: doc });
    }
  }
  data.folders = Array.from(folders.values());
  const { included } = scanAssets(assets, { scanText: true, customExcludes: "", includeExternal: true },
    { origin, route: world.data?.options?.route });
  const files = [], patterns = [];
  for (const file of included) {
    if (file.external) external.add(file.source);
    else if (file.wildcard) patterns.push(file.source);
    else files.push(file.source);
  }
  return { pack, data, documents, missing, external, excluded, files, patterns };
}

export async function saveChapter({ world, owner, plan, name }) {
  const { pack, data } = plan;
  name = name.trim();
  if (!name || !plan.documents.size) throw Error(t("ab_empty"));
  const ready = () => world.packs.get(pack.collection) === pack && builderPack(world, pack, owner);
  if (!ready()) throw Error(t("ab_unavailable"));
  if ((data.items?.length || data.actors?.length) && !pack.metadata.system) throw Error(t("ab_system"));
  const index = await pack.getIndex();
  if (Array.from(index.values()).some(entry => entry.name.trim() === name)) throw Error(t("ab_duplicate"));
  if (!ready()) throw Error(t("ab_unavailable"));
  const result = await pack.documentClass.create({ name, ...data }, {
    pack: pack.collection, keepEmbeddedIds: true, renderSheet: false
  });
  if (!result?.id) throw Error(t("ab_failed"));
  return result;
}

export async function checkChapterFiles({ files, route, signal, progress }) {
  const missing = [], unknown = [];
  let next = 0, done = 0;
  async function worker() {
    while (next < files.length) {
      signal.throwIfAborted();
      const path = files[next++];
      const url = route(path.split("/").map(encodeURIComponent).join("/"));
      try {
        const response = await fetch(url, {
          method: "HEAD", redirect: "error", signal: AbortSignal.any([signal, AbortSignal.timeout(15000)])
        });
        if ([404, 410].includes(response.status)) missing.push(path);
        else if (!response.ok) unknown.push(path);
      } catch {
        signal.throwIfAborted();
        unknown.push(path);
      }
      progress(++done, files.length);
    }
  }
  await Promise.all(Array.from({ length: 4 }, worker));
  return { missing, unknown };
}
