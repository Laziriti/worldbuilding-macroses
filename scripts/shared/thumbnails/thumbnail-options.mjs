import { t } from "../core/i18n.mjs";

export const msg = (key, data) => t("thumb_" + key, data);
export const choices = {
  mode: ["sync", "missing", "regenerate", "clear"],
  layout: ["sources", "flat"],
  fit: ["cover", "contain"],
  format: ["image/webp", "image/png", "image/jpeg"]
};
export const ranges = {
  concurrency: [1, 16], batchSize: [1, 200], limit: [0, Number.MAX_SAFE_INTEGER],
  width: [32, 2048], height: [32, 2048], softness: [0, 3, "any"],
  quality: [0.1, 1, "any"], videoTime: [0, 86400, "any"]
};

export function defaults(world) {
  return {
    world: true, packs: [], folder: `worlds/${world}/scene-thumbs`, layout: "sources",
    concurrency: 1, batchSize: 25, videoTime: 0, mode: "sync", width: 300, height: 100,
    fit: "cover", softness: 0.4, format: "image/webp", quality: 0.85, limit: 0,
    verify: true, repair: true, mkdir: true, write: true, unlock: false, preview: false
  };
}

function normalizeFolder(value) {
  const path = value.trim().replaceAll("\\", "/").replace(/\/+$/, "");
  if (!path || path.length > 600 || path.startsWith("//")) throw new Error(msg("path"));
  const parts = path.replace(/^\//, "").split(/\/+/);
  for (const part of parts) {
    let decoded;
    try { decoded = decodeURIComponent(part); }
    catch { throw new Error(msg("path")); }
    if (!decoded.trim() || /^\.{1,2}$/.test(decoded.trim()) || /[\\/:?#\x00-\x1f]|%[\da-f]{2}/i.test(decoded)) {
      throw new Error(msg("path"));
    }
  }
  return parts.join("/");
}

export function validate(raw, packs) {
  const options = { ...raw, packs: packs.filter(p => raw.packs.includes(p.collection)).map(p => p.collection) };
  if (!options.world && !options.packs.length) throw new Error(msg("select"));
  const clear = options.mode === "clear";
  for (const [key, values] of Object.entries(choices)) {
    if (clear && key !== "mode") continue;
    if (!values.includes(options[key])) throw new Error(msg("invalid", { field: msg(key) }));
  }
  for (const [key, [min, max, fractional]] of Object.entries(ranges)) {
    if (clear && !["concurrency", "limit", "batchSize"].includes(key)) continue;
    const value = Number(raw[key]);
    if (raw[key] === "" || !Number.isFinite(value) || (!fractional && !Number.isInteger(value)) || value < min || value > max) {
      throw new Error(msg("invalid", { field: msg(key) }));
    }
    options[key] = value;
  }
  if (clear) options.write = true;
  else options.folder = normalizeFolder(raw.folder);
  return options;
}

function safeId(id) {
  if (!id || !/^[a-z0-9_-][a-z0-9._-]*$/i.test(id)) throw new Error(msg("path"));
  return id;
}

export function destination(options, group) {
  if (options.layout === "flat") return options.folder;
  return `${options.folder}/${group.pack ? "compendiums" : "worlds"}/${safeId(group.id)}`;
}

export function filename(options, group, id, runId, type) {
  const ext = { "image/webp": "webp", "image/png": "png", "image/jpeg": "jpg" }[type];
  if (!ext) throw new Error(msg("empty"));
  const prefix = options.layout === "flat" ? `${group.pack ? "pack" : "world"}-${safeId(group.id)}--` : "";
  return `${prefix}${safeId(id)}-${safeId(runId)}.${ext}`;
}

export function inside(source, folder) {
  try {
    const url = new URL(source, document.baseURI);
    const target = new URL(folder + "/", document.baseURI);
    return /^https?:$/.test(url.protocol) && url.origin === target.origin &&
      decodeURI(url.pathname.slice(0, url.pathname.lastIndexOf("/") + 1)) === decodeURI(target.pathname);
  } catch { return false; }
}

export async function ensureFolder(Picker, folder, mkdir, cache) {
  const parts = folder.split("/");
  const protectedDepth = ["worlds", "systems", "modules"].includes(decodeURIComponent(parts[0])) ? 2 : 0;
  for (let i = 1; i <= parts.length; i++) {
    const path = parts.slice(0, i).join("/");
    if (cache.has(path)) continue;
    try { await Picker.browse("data", path); }
    catch (error) {
      if (!mkdir || i <= protectedDepth) throw error;
      try { await Picker.createDirectory("data", path); }
      catch (creationError) {
        // Another client may have created the directory concurrently.
        try { await Picker.browse("data", path); }
        catch { throw creationError; }
        cache.add(path);
        continue;
      }
      await Picker.browse("data", path);
    }
    cache.add(path);
  }
}

export function background(scene) {
  const levels = scene.levels?.contents ?? scene.levels?.values?.() ?? scene._source?.levels ?? [];
  const level = Array.from(levels).filter(l => l.background?.src)
    .sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0))[0];
  if (level) return { source: level.background.src, label: level.name || level.id || level._id || msg("level") };
  const source = scene.background?.src || scene._source?.background?.src || scene.img || scene._source?.img;
  if (!source) throw new Error(msg("noBackground"));
  return { source, label: msg("background") };
}

export function reportPath(path) {
  return /^\s*data:/i.test(path) ? msg("embedded") : path || null;
}
