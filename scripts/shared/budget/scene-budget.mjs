import { language, t } from "../core/i18n.mjs";
import { measureFiles } from "./budget-files.mjs";

const asset = /\.(?:webp|png|jpe?g|avif|gif|apng|svg|bmp|ico|webm|mp4|m4v|ogv|mov|mp3|ogg|oga|opus|wav|flac|m4a|aac|json|glb|gltf|woff2?|ttf|otf)$/i;
const collections = ["tiles", "tokens", "drawings", "notes", "templates", "sounds", "lights", "walls", "regions"];
const encoder = new TextEncoder();
const bytes = value => encoder.encode(JSON.stringify(value)).byteLength;

function visitFlags(value, visit) {
  if (!value || typeof value !== "object") return;
  for (const [key, child] of Object.entries(value)) {
    if (key === "flags") visit(child);
    else visitFlags(child, visit);
  }
}

function flagPaths(value, base, paths = new Set()) {
  if (typeof value === "string" && !/[\r\n<>]/.test(value)) {
    const url = URL.parse(value.trim(), base);
    if (url && /^https?:$/.test(url.protocol) && asset.test(url.pathname)) paths.add(value.trim());
  } else if (value && typeof value === "object") {
    for (const child of Object.values(value)) flagPaths(child, base, paths);
  }
  return paths;
}

function resource({ files, base }, src) {
  const url = URL.parse(src, base);
  const issue = !url || !/^https?:$/.test(url.protocol) ? t("budget_invalid")
    : url.pathname.includes("*") ? t("budget_wildcard") : null;
  if (url) url.hash = "";
  const key = issue ? src : url.href;
  if (!files.has(key)) {
    files.set(key, {
      src, url: issue ? null : key, bytes: null, method: null,
      kinds: [], references: 0, status: issue
    });
  }
  return files.get(key);
}

function register(ctx, doc, snapshot) {
  const key = doc.uuid ?? doc.documentName + "." + doc.id;
  if (!ctx.documents.has(key)) {
    const raw = snapshot ?? doc.toObject();
    const meta = { bytes: bytes(raw), flagsBytes: 0, paths: new Set() };
    visitFlags(raw, flags => {
      meta.flagsBytes += bytes(flags);
      // Scene paths are collected separately after applying the level filter.
      if (!snapshot && ctx.options.scanFlags) flagPaths(flags, ctx.base, meta.paths);
    });
    ctx.documents.set(key, meta);
  }
  return ctx.documents.get(key);
}

function collectScene(ctx, scene, levelId) {
  const { options, game } = ctx;
  const raw = scene.toObject();
  const meta = register(ctx, scene, raw);
  const current = levelId && scene.levels?.get(levelId);
  const filter = options.scope === "view" && current;
  const visible = new Set([current?.id, ...(current?.visibility?.levels ?? [])]);
  const levels = (scene.levels?.contents ?? []).filter(level => !filter || visible.has(level.id));
  const files = new Set();

  function add(src, kind) {
    if (typeof src !== "string" || !src.trim()) return;
    const row = resource(ctx, src.trim());
    const label = t("budget_" + kind);
    if (!row.kinds.includes(label)) row.kinds.push(label);
    row.references++;
    files.add(row);
  }

  function addFlags(flags) {
    if (options.scanFlags) {
      for (const path of flagPaths(flags, ctx.base)) add(path, "flag");
    }
  }

  addFlags(raw.flags);
  for (const level of levels) {
    add(level.background?.src, "background");
    add(level.foreground?.src, "foreground");
    add(level.fog?.src, "fog");
    addFlags(level.flags);
  }

  for (const key of collections) {
    if (key === "sounds" && !options.audio) continue;
    const snapshots = new Map(raw[key]?.map(data => [data._id, data]));
    for (const doc of scene[key] ?? []) {
      if (filter && typeof doc.includedInLevel === "function" &&
          !levels.some(level => doc.includedInLevel(level))) continue;
      const data = snapshots.get(doc.id) ?? doc.toObject();
      if (options.scanFlags) visitFlags(data, addFlags);
      switch (key) {
        case "tiles": case "notes": add(doc.texture?.src, key); break;
        case "drawings": case "templates": add(doc.texture, key); break;
        case "sounds": add(doc.path, key); break;
        case "tokens":
          add(doc.texture?.src, key);
          if (doc.ring?.enabled) add(doc.ring.subject?.texture, "ring");
          if (Array.isArray(data.effects)) for (const icon of data.effects) add(icon, "effect");
          add(data.overlayEffect, "overlay");
          for (const effect of doc.actor?.temporaryEffects ?? []) add(effect.img, "temporary");
          break;
      }
    }
  }

  // Token deltas are already in the scene. Count each base actor once across all levels.
  let actorBytes = 0, actorFlagsBytes = 0, missingActors = 0;
  if (options.actors) {
    const ids = new Set(Array.from(scene.tokens ?? [], token => token.actorId).filter(Boolean));
    for (const id of ids) {
      const actor = game.actors?.get(id);
      if (!actor) {
        missingActors++;
        continue;
      }
      const info = register(ctx, actor);
      actorBytes += info.bytes;
      actorFlagsBytes += info.flagsBytes;
      for (const path of info.paths) add(path, "actorFlag");
    }
  }

  const playlist = options.playlist && raw.playlist && game.playlists?.get(raw.playlist);
  const music = playlist ? register(ctx, playlist) : { bytes: 0, flagsBytes: 0 };
  if (playlist) {
    for (const sound of playlist.sounds ?? []) add(sound.path, "track");
    for (const path of music.paths) add(path, "playlistFlag");
  }

  return {
    id: scene.id, name: scene.name, levelName: current?.name ?? null,
    resourceScope: filter ? "view" : "all",
    sceneBytes: meta.bytes, sceneFlagsBytes: meta.flagsBytes,
    actorBytes, actorFlagsBytes, missingActors,
    playlistBytes: music.bytes, playlistFlagsBytes: music.flagsBytes,
    dataBytes: meta.bytes + actorBytes + music.bytes,
    flagsBytes: meta.flagsBytes + actorFlagsBytes + music.flagsBytes,
    files
  };
}

function totals(dataBytes, files) {
  let resourceBytes = 0, unknownResources = 0;
  for (const file of files.values()) {
    if (file.bytes === null) unknownResources++;
    else resourceBytes += file.bytes;
  }
  return {
    dataBytes, resourceBytes, resourceCount: files.size, unknownResources,
    estimatedTotalBytes: dataBytes + resourceBytes
  };
}

export async function calculateBudget({ game, scene, levelId, base, settings, signal, progress }) {
  const options = scene ? settings : { ...settings, scope: "all", allowGet: false };
  const ctx = { game, base, options, documents: new Map(), files: new Map() };
  const entries = [];
  let tick = performance.now();
  for (const doc of scene ? [scene] : game.scenes) {
    signal.throwIfAborted();
    entries.push(collectScene(ctx, doc, levelId));
    if (performance.now() - tick > 40) {
      await new Promise(resolve => setTimeout(resolve, 0));
      tick = performance.now();
    }
  }
  const files = [...ctx.files.values()];
  await measureFiles(files, options.allowGet, signal, progress);
  signal.throwIfAborted();
  const report = { generatedAt: new Date().toISOString(), world: game.world.id, options };
  const scenes = entries.map(({ files, ...data }) => ({ ...data, ...totals(data.dataBytes, files) }));
  if (scene) {
    files.sort((a, b) => (b.bytes ?? -1) - (a.bytes ?? -1));
    return { ...report, mode: "scene", summary: scenes[0], files };
  }
  scenes.sort((a, b) => b.estimatedTotalBytes - a.estimatedTotalBytes || a.name.localeCompare(b.name, language()));
  let dataBytes = 0;
  for (const doc of ctx.documents.values()) dataBytes += doc.bytes;
  return { ...report, mode: "world", uniqueTotals: totals(dataBytes, ctx.files), scenes };
}
