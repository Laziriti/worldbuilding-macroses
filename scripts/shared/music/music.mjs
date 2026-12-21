import { t } from "../core/i18n.mjs";
import { MODULE_ID } from "../core/module.mjs";

const key = "musicManager";

export function registerMusicSettings() {
  game.settings.register(MODULE_ID, key, { scope: "user", config: false, type: Object, default: {} });
}

export function preferences(saved, width, height) {
  function limit(value, fallback, min, max) {
    return Math.max(min, Math.min(max, Number.isFinite(value) ? value : fallback));
  }
  const w = limit(saved.windowWidth, Math.min(1100, width - 100), Math.min(620, width - 16), width - 16);
  const h = limit(saved.windowHeight, Math.floor(height * 0.6), 280, Math.floor(height * 0.75));
  const columns = Array.isArray(saved.columns) ? saved.columns.slice(0, 8) : [];
  while (columns.length < 2) columns.push({ mode: columns.length ? "compendium" : "world" });
  return {
    windowWidth: w, windowHeight: h,
    windowLeft: limit(saved.windowLeft, Math.round((width - w) / 2), 8, width - w - 8),
    windowTop: limit(saved.windowTop, Math.round((height - h) / 2), 8, height - h - 8),
    fontSize: limit(saved.fontSize, 13, 10, 18),
    maxColumnWidth: limit(saved.maxColumnWidth, 440, 260, 900),
    previewVolume: limit(saved.previewVolume, 0.5, 0, 1),
    track: {
      channel: typeof saved.track?.channel === "string" ? saved.track.channel : "music",
      volume: limit(saved.track?.volume, 0.5, 0, 1),
      repeat: saved.track?.repeat === true
    },
    modes: {
      folders: saved.modes?.folders === "copy" ? "copy" : "move",
      playlists: saved.modes?.playlists === "move" ? "move" : "copy",
      sounds: saved.modes?.sounds === "move" ? "move" : "copy"
    },
    columns: columns.map(column => ({
      mode: column?.mode === "compendium" ? "compendium" : "world",
      packId: typeof column?.packId === "string" ? column.packId : null
    }))
  };
}

export function musicSettings() {
  let saved = game.settings.get(MODULE_ID, key);
  if (!saved?.columns) {
    try { saved = JSON.parse(localStorage.getItem("music-manager-v14-settings")); } catch {}
  }
  const state = preferences(saved ?? {}, innerWidth, innerHeight);
  let timer, pending = Promise.resolve();
  let last = JSON.stringify(game.settings.get(MODULE_ID, key));
  function flush() {
    clearTimeout(timer);
    const data = preferences(state, innerWidth, innerHeight);
    const snapshot = JSON.stringify(data);
    if (snapshot !== last) {
      last = snapshot;
      pending = pending.then(() => game.settings.set(MODULE_ID, key, data)).catch(error => {
        last = "";
        console.error(error);
        ui.notifications.warn(t("musicSaveError"));
      });
    }
    return pending;
  }
  function save() {
    clearTimeout(timer);
    timer = setTimeout(flush, 400);
  }
  return { state, save, flush };
}

export const id = doc => doc.id ?? doc._id;
export const parent = doc => doc.folder?.id ?? doc.folder?._id ?? doc.folder ?? null;
export const values = collection => Array.from(collection.values());

export function musicTree(folders, playlists, compare = (a, b) => a.name.localeCompare(b.name)) {
  const root = { children: [], lists: [] };
  const nodes = new Map(folders.map(doc => [id(doc), { doc, children: [], lists: [] }]));
  const container = doc => nodes.get(parent(doc)) ?? root;
  for (const node of nodes.values()) container(node.doc).children.push(node);
  for (const list of playlists) container(list).lists.push(list);
  for (const node of [root, ...nodes.values()]) {
    node.children.sort((a, b) => compare(a.doc, b.doc));
    node.lists.sort(compare);
  }
  function count(node) {
    node.count = node.lists.length + node.children.reduce((sum, child) => sum + count(child), 0);
    return node.count;
  }
  count(root);
  return root;
}

export function writable(pack) {
  return game.user.isGM && (!pack || (game.packs.get(pack.collection) === pack && !(pack.locked ?? pack.metadata?.locked)));
}

export function requireWrite(pack) {
  if (!writable(pack)) throw Error(t("musicLocked"));
}

function clean(doc, duplicate) {
  const data = doc.toObject ? doc.toObject() : structuredClone(doc);
  for (const field of ["_id", "id", "playing", "pausedTime", "sort", "ownership", "pack", "_stats"]) delete data[field];
  if (duplicate) data.name = t("musicDuplicateName", { name: data.name });
  return data;
}

export async function playlist(pack, key) {
  const doc = pack ? await pack.getDocument(key) : game.playlists.get(key);
  if (!doc) throw Error(t("musicMissing"));
  return doc;
}

export async function transfer(ref, dest, target, move = false, duplicate = false) {
  requireWrite(dest);
  const { pack, type, doc } = ref;
  const options = dest ? { pack: dest.collection } : {};
  const moving = move && !pack && !dest;
  if (type === "sound") {
    if (!target) throw Error(t("musicNeedList"));
    const source = await playlist(pack, ref.listId);
    const sound = source.sounds.get(id(doc));
    if (!sound) throw Error(t("musicMissing"));
    if (moving && target === ref.listId) return;
    const list = await playlist(dest, target);
    requireWrite(dest);
    const created = await list.createEmbeddedDocuments("PlaylistSound", [clean(sound, duplicate)]);
    if (!created?.length) throw Error(t("musicFailed"));
    if (moving) await source.deleteEmbeddedDocuments("PlaylistSound", [id(doc)]);
    return;
  }
  if (type === "folder" && pack === dest) {
    const seen = new Set([id(doc)]);
    const folders = pack ? pack.folders : game.folders;
    for (let cursor = target; cursor;) {
      if (seen.has(cursor)) throw Error(t("musicCycle"));
      seen.add(cursor);
      const folder = folders.get(cursor);
      if (!folder) throw Error(t("musicMissing"));
      cursor = parent(folder);
    }
  }
  if (moving) return doc.update({ folder: target });

  async function listData(entry, folder, rename) {
    const data = clean(await playlist(pack, id(entry)), rename);
    data.folder = folder;
    data.sounds = data.sounds.map(sound => clean(sound, false));
    return data;
  }
  if (type === "playlist") {
    const data = await listData(doc, target, duplicate);
    requireWrite(dest);
    return CONFIG.Playlist.documentClass.create(data, options);
  }
  async function copyFolder(node, folder, rename) {
    requireWrite(dest);
    const { name, color } = clean(node.doc, rename);
    const created = await CONFIG.Folder.documentClass.create({ type: "Playlist", name, color, folder }, options);
    if (!created) throw Error(t("musicFailed"));
    if (node.lists.length) {
      const data = await Promise.all(node.lists.map(entry => listData(entry, created.id, false)));
      requireWrite(dest);
      const copies = await CONFIG.Playlist.documentClass.createDocuments(data, options);
      if (copies.length !== data.length) throw Error(t("musicFailed"));
    }
    for (const child of node.children) await copyFolder(child, created.id, false);
  }
  return copyFolder(ref.node, target, duplicate);
}
