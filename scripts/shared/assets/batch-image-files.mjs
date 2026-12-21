import { bic, decode, encode, folder, targets, validateBackup } from "./batch-images.mjs";

async function request(path, method = "GET") {
  const response = await fetch(encode(path), { method, cache: "no-store" });
  if (!response.ok) throw Error("HTTP " + response.status);
  return response;
}

export async function readBackup(path, game) {
  path = decode(path).replace(/^\//, "");
  if (!/^[^\\:*?"<>|]+\.json$/i.test(path) || path.split("/").includes("..") || path.startsWith("/"))
    throw Error(bic("invalid"));
  return validateBackup(await (await request(path)).json(), game);
}

export async function missingFiles(paths, progress) {
  const missing = [];
  for (const [i, path] of paths.entries()) {
    progress(i, paths.length);
    try { await request(path, "HEAD"); } catch { missing.push(path); }
  }
  return missing;
}

async function convert(path, { quality, targetFormat, maxResolution }) {
  const source = await (await request(path)).blob();
  const url = URL.createObjectURL(source);
  const canvas = document.createElement("canvas");
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const { naturalWidth: w, naturalHeight: h } = image;
    if (!w || !h) throw Error(bic("unavailable"));
    const scale = maxResolution ? Math.min(1, maxResolution / Math.max(w, h)) : 1;
    canvas.width = Math.max(1, Math.round(w * scale));
    canvas.height = Math.max(1, Math.round(h * scale));
    canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
    const type = "image/" + targetFormat;
    const blob = await new Promise(resolve => canvas.toBlob(resolve, type, quality));
    if (!blob?.size || blob.type !== type) throw Error(bic("codec", { type }));
    return { blob, size: source.size };
  } finally {
    URL.revokeObjectURL(url);
    canvas.width = canvas.height = 0;
  }
}

async function upload(Picker, dir, file) {
  const result = await Picker.upload("data", dir, file, {}, { notify: false });
  if (!result?.path || result.error) throw Error(result?.error || bic("upload"));
  return decode(result.path.replace(/^\//, ""));
}

async function saveBackup(Picker, config, game, map, count) {
  const { scope, compendiumId, categories, targetFormat, quality, updateRefs } = config;
  const scopeId = scope === "world" ? "world--" + game.world.id : "pack--" + compendiumId.replaceAll(".", "_");
  const dir = folder + "/" + scopeId;
  for (const path of [folder, dir]) {
    try { await Picker.browse("data", path); }
    catch { await Picker.createDirectory("data", path); }
  }
  const timestamp = new Date().toISOString();
  const backup = {
    version: "3.2", timestamp, scope, scopeId, compendiumId, categories, targetFormat, quality, updateRefs,
    totalFiles: count, pathMap: Object.fromEntries(map),
    originalFiles: [...new Set([...map.keys()].map(decode))],
    newFiles: [...new Set([...map.values()].map(decode))]
  };
  validateBackup(backup, game);
  const suffix = categories.length <= 3 ? categories.join("-") : categories.length + "cats";
  const name = "backup_" + timestamp.replace(/[:.]/g, "-") + "_" + suffix + ".json";
  return upload(Picker, dir, new File([JSON.stringify(backup, null, 2)], name, { type: "application/json" }));
}

export async function convertFiles({ files, config, game, Picker, stats, progress }) {
  const map = new Map(), directories = new Map();
  if (!targets.includes(config.targetFormat)) throw Error(bic("invalid"));
  let index = 0;
  for (const [path, variants] of files) {
    progress(index++, files.size);
    try {
      const prefix = path.slice(0, path.lastIndexOf("/") + 1);
      const dir = prefix.slice(0, -1);
      if (!directories.has(dir)) {
        const listing = await Picker.browse("data", dir);
        directories.set(dir, new Set(listing.files.map(p => decode(p).split("/").at(-1).toLowerCase())));
      }
      const used = directories.get(dir);
      const base = path.slice(prefix.length, path.lastIndexOf("."));
      let name = base + "." + config.targetFormat;
      for (let i = 2; used.has(name.toLowerCase()); i++) name = base + "-" + i + "." + config.targetFormat;
      const { blob, size } = await convert(path, config);
      const previous = globalThis.CONFIG?.SUPPRESS_MEDIA_OPTIMIZER;
      let uploaded;
      try {
        if (globalThis.CONFIG) CONFIG.SUPPRESS_MEDIA_OPTIMIZER = true;
        uploaded = await upload(Picker, dir, new File([blob], name, { type: blob.type }));
      } finally {
        if (globalThis.CONFIG) CONFIG.SUPPRESS_MEDIA_OPTIMIZER = previous;
      }
      if (uploaded !== prefix + name) throw Error(bic("unexpected", { path: uploaded }));
      used.add(name.toLowerCase());
      // Keep each spelling reversible, including double encoding and collision suffixes.
      for (const raw of variants) map.set(raw, raw.slice(0, raw.lastIndexOf(".")) + name.slice(base.length));
      stats.before += size;
      stats.after += blob.size;
      stats.converted++;
    } catch (error) {
      stats.errors.push(path + " — " + error.message);
    }
  }
  if (map.size) {
    try { stats.backup = await saveBackup(Picker, config, game, map, stats.converted); }
    catch (error) {
      stats.errors.push(bic("noBackup") + " " + error.message);
      map.clear();
    }
  }
  return map;
}
