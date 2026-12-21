import { t } from "./core/i18n.mjs";

const values = collection => collection?.contents ?? Array.from(collection?.values?.() ?? []);
const folderId = doc => doc.folder?.id ?? doc.folder;

function folderScenes(docs, folders, id, seen = new Set()) {
  if (seen.has(id)) return [];
  seen.add(id);
  const folder = folders.find(item => item.id === id);
  const compare = folder?.sorting === "m"
    ? (a, b) => (a.sort ?? 0) - (b.sort ?? 0)
    : (a, b) => a.name.localeCompare(b.name);
  const children = list => list.filter(doc => folderId(doc) === id).sort(compare);
  const scenes = children(docs);
  for (const child of children(folders)) {
    scenes.push(...folderScenes(docs, folders, child.id, seen));
  }
  return scenes;
}

export async function droppedScenes(data, game, resolve) {
  if (typeof data?.uuid !== "string") return null;
  if (data.type === "Scene") {
    const scene = await resolve(data.uuid);
    return scene?.documentName === "Scene" ? [scene] : null;
  }
  if (data.type !== "Folder") return null;
  const match = /^Compendium\.([^.]+\.[^.]+)\.Folder\.([^.]+)$/.exec(data.uuid);
  if (match) {
    const pack = game.packs.get(match[1]);
    if (pack?.documentName !== "Scene") return null;
    return folderScenes(await pack.getDocuments(), values(pack.folders), match[2]);
  }
  const folder = await resolve(data.uuid);
  if (folder?.documentName !== "Folder" || folder.type !== "Scene") return null;
  return folderScenes(values(game.scenes), values(game.folders).filter(f => f.type === "Scene"), folder.id);
}

export function background(scene) {
  return scene.background?.src || values(scene.levels).find(level => level.background?.src)?.background.src;
}

export function assetPath(path) {
  return /^(https?:|data:|blob:|\/)/i.test(path) ? path : foundry.utils.getRoute?.(path) ?? path;
}

function mediaSize(src, signal) {
  return new Promise(resolve => {
    const path = assetPath(src);
    const video = /\.(webm|mp4|m4v|ogg|ogv)(?:[?#].*)?$/i.test(src) || /^data:video\//i.test(src);
    const media = document.createElement(video ? "video" : "img");
    const cancel = () => finish(null);
    const timer = setTimeout(cancel, 15000);
    function finish(size) {
      clearTimeout(timer);
      signal.removeEventListener("abort", cancel);
      media.onerror = media.onload = media.onloadedmetadata = null;
      media.removeAttribute("src");
      if (video) media.load();
      resolve(size);
    }
    signal.addEventListener("abort", cancel, { once: true });
    media.onerror = cancel;
    if (video) {
      media.preload = "metadata";
      media.onloadedmetadata = () => finish({ width: media.videoWidth, height: media.videoHeight });
    } else {
      media.onload = () => finish({ width: media.naturalWidth, height: media.naturalHeight });
    }
    media.src = path;
  });
}

function validSize(size) {
  return Number.isFinite(size?.width) && size.width > 0 && Number.isFinite(size.height) && size.height > 0;
}

function targetRect(scene) {
  if (!game.user.isGM) throw new Error(t("sc2t_gm"));
  if (!canvas.ready || canvas.scene !== scene) throw new Error(t("sc2t_changed"));
  const rect = canvas.dimensions?.sceneRect;
  if (!validSize(rect) || !Number.isFinite(rect.x) || !Number.isFinite(rect.y)) {
    throw new Error(t("sc2t_rect"));
  }
  return rect;
}

export async function createSceneTiles({ scene, entries, options, signal }) {
  if (!entries.length || signal.aborted) return;
  targetRect(scene);
  const sizes = new Map();
  if (options.sizeMode === "original") {
    for (const { src, name } of entries) {
      if (sizes.has(src)) continue;
      const size = await mediaSize(src, signal);
      if (signal.aborted) return;
      if (!validSize(size)) throw new Error(t("sc2t_dimensions", { name }));
      sizes.set(src, size);
    }
  }

  // Read geometry and stacking order again after loading media.
  const rect = targetRect(scene);
  const top = scene.tiles.contents.reduce((max, tile) => Math.max(max, tile.sort ?? 0), 0);
  const tiles = entries.map((entry, index) => {
    const size = options.sizeMode === "original" ? sizes.get(entry.src)
      : options.sizeMode === "source-scene" ? entry : rect;
    if (!validSize(size)) throw new Error(t("sc2t_dimensions", { name: entry.name }));
    return {
      texture: { src: entry.src, anchorX: 0, anchorY: 0 },
      x: rect.x, y: rect.y, width: size.width, height: size.height,
      sort: top + (index + 1) * 100,
      hidden: options.hideRest && index > 0,
      locked: options.lockTiles,
      flags: { world: { stageName: entry.name, stageIndex: index + 1, sourceSceneUuid: entry.uuid } }
    };
  });
  const created = await scene.createEmbeddedDocuments("Tile", tiles);
  return created.length;
}
