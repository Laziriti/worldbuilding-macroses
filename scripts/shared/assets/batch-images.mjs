import { t } from "../core/i18n.mjs";

export const bic = (key, data) => t("bic_" + key, data);
export const categories = {
  scenes: "Scene", actors: "Actor", items: "Item", journals: "JournalEntry",
  tables: "RollTable", macros: "Macro", cards: "Cards", playlists: "Playlist"
};
export const formats = ["png", "jpg", "gif", "bmp", "tiff", "svg", "webp", "avif"];
export const targets = ["webp", "png", "jpeg", "avif"];
export const folder = "batch-image-converter-backups";

export function decode(path) {
  for (let i = 0; i < 8; i++) {
    let next;
    try { next = decodeURIComponent(path); } catch { break; }
    if (path === next) break;
    path = next;
  }
  return path;
}

export const encode = path => path.split("/").map(encodeURIComponent).join("/").replaceAll("'", "%27");
const local = path => path && !/[\\:*?"<>|\x00-\x1f]/.test(path) &&
  path.split("/").every(part => part && !/[. ]$/.test(part));
const extension = path => path.split(".").at(-1).toLowerCase().replace(/^jpeg$/, "jpg").replace(/^tif$/, "tiff");

// Match complete fields and quoted references inside HTML and macro commands.
function references(text, visit) {
  const match = raw => {
    const [, slash, value, suffix] = /^(\/?)([^?#]*)(.*)$/s.exec(raw);
    if (!/\.(png|jpe?g|gif|bmp|tiff?|svg|webp|avif)$/i.test(value)) return raw;
    const path = decode(value);
    if (!local(path)) return raw;
    const replacement = visit(path, value);
    return replacement ? slash + replacement + suffix : raw;
  };
  if (!/["'\x60<>]/.test(text)) return match(text);
  return text.replace(/"[^"\r\n]*"|'[^'\r\n]*'|\x60[^\x60\r\n]*\x60/g,
    token => token[0] + match(token.slice(1, -1)) + token[0]);
}

function changes(source, visit, scene = false) {
  function walk(object, root = false) {
    let result = object;
    for (const [key, value] of Object.entries(object)) {
      if (key === "_id" || (root && scene && key === "levels")) continue;
      const next = typeof value === "string" ? references(value, visit)
        : value && typeof value === "object" ? walk(value) : value;
      if (next === value) continue;
      if (result === object) result = root ? {} : Array.isArray(object) ? [...object] : { ...object };
      result[key] = next;
    }
    return result;
  }
  const patch = walk(source, true);
  return patch === source ? null : patch;
}

export async function documents(config, game) {
  if (config.scope === "world") {
    const collections = config.categories.map(key => game[key === "journals" ? "journal" : key]);
    if (collections.some(c => !c)) throw Error(bic("unavailable"));
    return { docs: collections.flatMap(c => Array.from(c.values())) };
  }
  const pack = game.packs.get(config.compendiumId);
  if (!pack?.getDocuments) throw Error(bic("unavailable"));
  return { pack, docs: await pack.getDocuments() };
}

export function scan(docs, config) {
  const files = new Map(), affected = [];
  const exclude = config.excludePaths.map(p => decode(p).replace(/^\/+/, ""));
  for (const doc of docs) {
    let found = false;
    const collect = (path, raw) => {
      const ext = extension(path);
      if (!config["src_" + ext] || ext === extension(config.targetFormat) ||
          (config.skipIcons && path.startsWith("icons/")) ||
          (config.skipSystems && path.startsWith("systems/")) ||
          (config.skipModules && path.startsWith("modules/")) ||
          exclude.some(p => path.includes(p))) return;
      if (!files.has(path)) files.set(path, new Set());
      files.get(path).add(raw);
      found = true;
    };
    changes(doc.toObject(), collect, !!doc.levels?.contents);
    for (const level of doc.levels?.contents ?? []) changes(level.toObject(), collect);
    if (found) affected.push(doc);
  }
  return { files, affected };
}

export async function update({ docs, pack }, map, stats, progress) {
  const locked = pack?.locked;
  const replace = (_, raw) => map.get(raw);
  try {
    if (locked) await pack.configure({ locked: false });
    for (const [index, doc] of docs.entries()) {
      progress(index, docs.length);
      try {
        const levels = doc.levels?.contents;
        const patch = changes(doc.toObject(), replace, !!levels);
        if (patch) {
          await doc.update(patch);
          stats.docs++;
        }
        const updates = [];
        for (const level of levels ?? []) {
          const data = changes(level.toObject(), replace);
          if (data) updates.push({ _id: level.id, ...data });
        }
        if (updates.length) {
          await doc.updateEmbeddedDocuments(levels[0].documentName ?? "Level", updates);
          stats.levels += updates.length;
          if (!patch) stats.docs++;
        }
      } catch (error) {
        stats.errors.push((doc.name || doc.id) + " — " + error.message);
      }
    }
  } finally {
    if (locked) await pack.configure({ locked: true });
  }
}

export function validateBackup(data, game) {
  const invalid = () => { throw Error(bic("invalid")); };
  if (!data?.pathMap || !Array.isArray(data.categories) || !data.categories.length ||
      data.categories.some(k => !Object.hasOwn(categories, k))) invalid();
  let compendiumId = data.compendiumId;
  if (data.scope === "world") {
    if (data.scopeId !== "world--" + game.world.id) invalid();
  } else if (data.scope === "compendium") {
    const ids = [...game.packs.keys()].filter(id => "pack--" + id.replaceAll(".", "_") === data.scopeId &&
      (!compendiumId || id === compendiumId));
    if (ids.length !== 1) invalid();
    compendiumId = ids[0];
  } else invalid();
  const reverse = new Map(), originals = new Set(), converted = new Map();
  for (const [before, after] of Object.entries(data.pathMap)) {
    if (typeof after !== "string") invalid();
    const a = decode(before), b = decode(after);
    if (!local(a) || !local(b) || !formats.includes(extension(a)) || !formats.includes(extension(b)) ||
        extension(a) === extension(b) || a.slice(0, a.lastIndexOf("/") + 1) !== b.slice(0, b.lastIndexOf("/") + 1) ||
        /["'\x60<>?#\r\n]/.test(before + after) || reverse.has(after) ||
        (converted.has(b) && converted.get(b) !== a)) invalid();
    reverse.set(after, before);
    originals.add(a);
    converted.set(b, a);
  }
  if (!reverse.size || [...originals].some(p => converted.has(p))) invalid();
  return { ...data, compendiumId, reverse, originals: [...originals], converted: [...converted.keys()] };
}

export function cleanupScripts(paths) {
  if (!paths.length || paths.some(p => !local(p) || !formats.includes(extension(p)))) throw Error(bic("invalid"));
  const warning = bic("confirm", { n: paths.length });
  const bat = ["@echo off", "setlocal DisableDelayedExpansion", "chcp 65001 >nul",
    "echo " + warning, 'set "answer="', 'set /p "answer=YES: "',
    'set answer | findstr /x /c:"answer=YES" >nul || exit /b 1'];
  const sh = ["#!/bin/bash", "echo '" + warning.replaceAll("'", "'\\''") + "'",
    'read -r -p "YES: " answer', '[ "$answer" = YES ] || exit 1'];
  for (const p of paths) {
    const file = ".\\" + p.replaceAll("/", "\\").replaceAll("%", "%%");
    bat.push('if exist "' + file + '" if not exist "' + file + '\\*" del /p "' + file + '"');
    sh.push("file='./" + p.replaceAll("'", "'\\''") + "'", '[ -f "$file" ] && rm -i "$file"');
  }
  return { bat: bat.join("\r\n"), sh: sh.join("\n") };
}
