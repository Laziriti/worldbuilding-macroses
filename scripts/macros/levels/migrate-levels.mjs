import { existingMode, promptSettings } from "../../shared/levels/level-dialog.mjs";
import { at, defaultId, inspectTiles, levelData, message, parseLevels, rangeIds,
  regionsFor, visibility } from "../../shared/levels/level-migration.mjs";
import { planSurfaces } from "../../shared/levels/level-surfaces.mjs";

let running = false;
const hasField = (type, key) => !!globalThis.CONFIG?.[type]?.documentClass?.schema?.fields?.[key];
const stairs = /Levels Stair\s+(-?\d+(?:\.\d+)?)\s*-\s*(-?\d+(?:\.\d+)?)/i;

async function migrateStair(region, match, levels, warnings) {
  const ends = match.slice(1).map(z => at(levels, z)).sort((a,b) => a.bottom-b.bottom);
  const [low, high] = ends;
  const existing = region.behaviors.some(b => b.type === "changeLevel");
  if (low === high || (!existing && !CONFIG.RegionBehavior?.dataModels?.changeLevel)) {
    warnings.push(message(low === high ? "same" : "missingBehavior", { name: region.name }));
    return false;
  }
  await region.update({
    elevation: { bottom: low.bottom, top: high.top },
    ...(hasField("Region", "levels") ? { levels: ends.map(l => l.id) } : {})
  });
  if (!existing) {
    const created = await region.createEmbeddedDocuments("RegionBehavior", [{
      type: "changeLevel", disabled: false, name: message("change", { a: low.name, b: high.name })
    }]);
    if (!created.length) throw new Error(message("missingBehavior", { name: region.name }));
  }
  const scripts = region.behaviors.filter(b => b.type === "executeScript" &&
    (/levels/i.test(b.system?.source) || /levels/i.test(b.name)));
  if (scripts.length) await region.deleteEmbeddedDocuments("RegionBehavior", scripts.map(b => b.id));
  return true;
}

async function batch(scene, type, updates) {
  for (let i = 0; i < updates.length; i += 100) {
    await scene.updateEmbeddedDocuments(type, updates.slice(i, i+100));
  }
  return updates.length;
}

async function reassign(scene, levels, old, promoted, report) {
  const { settings, warnings, updated, flags } = report;
  const types = [
    ["Wall", scene.walls, "wall"], ["Tile", scene.tiles, "own"],
    ["AmbientLight", scene.lights, settings.lightRangePolicy],
    ["AmbientSound", scene.sounds, settings.lightRangePolicy],
    ["Note", scene.notes, "own"], ["Drawing", scene.drawings, "own"],
    ["Token", scene.tokens], ["Region", scene.regions]
  ];
  for (const [type, collection, policy] of types) {
    const field = type === "Token" ? "level" : "levels";
    const supported = hasField(type, field);
    if (!supported) warnings.push(message("skipped", { field: type+"."+field }));
    const updates = [];
    for (const doc of collection ?? []) {
      for (const [key, value] of Object.entries(doc.flags?.levels ?? {})) {
        if (!value || key === "rangeTop" || key === "rangeBottom") continue;
        const id = type+"."+key;
        flags[id] = (flags[id] ?? 0)+1;
      }
      if (type === "Region") {
        if (doc.flags?.world?.levelsMigration?.surface) continue;
        const match = doc.name?.match(stairs);
        if (match && await migrateStair(doc, match, levels, warnings)) {
          report.stairs++;
          continue;
        }
      }
      if (!supported || (type === "Tile" && promoted.has(doc.id))) continue;
      if (type === "Token") {
        const level = at(levels, doc.elevation).id;
        if (doc.level !== level) updates.push({ _id: doc.id, level });
        continue;
      }
      const current = [...(doc.levels ?? [])];
      const wh = doc.flags?.["wall-height"];
      const strip = type === "Region" || (type === "Wall" && wh?.bottom == null && wh?.top == null);
      const next = strip ? current.filter(id => !old.has(id)) : rangeIds(levels, doc, policy);
      if (current.length !== next.length || next.some(id => !current.includes(id))) {
        updates.push({ _id: doc.id, levels: next });
      }
    }
    updated[type] = await batch(scene, type, updates);
  }
  if (Object.keys(flags).length) warnings.push(message("flags", { flags: Object.keys(flags).join(", ") }));
}

async function migrate(scene, Dialog, progress) {
  const raw = scene.flags?.levels?.sceneLevels;
  if (!Array.isArray(raw) || !raw.length) {
    ui.notifications.warn(message("empty", { name: foundry.utils.escapeHTML(scene.name) }));
    return null;
  }
  const dim = scene.dimensions ?? {};
  const rect = { x: dim.sceneX ?? 0, y: dim.sceneY ?? 0,
    width: dim.sceneWidth ?? scene.width, height: dim.sceneHeight ?? scene.height };
  const warnings = [];
  const levels = parseLevels(raw, warnings);
  if (!levels.length || !(rect.width > 0 && rect.height > 0)) {
    ui.notifications.error(message(levels.length ? "dimensions" : "noValid"));
    return null;
  }
  const existing = [...scene.levels.contents];
  const onlyDefault = existing.length === 1 && existing[0].id === defaultId;
  let mode = "new";
  if ((existing.length && !onlyDefault) || scene.flags?.world?.levelsMigration) {
    mode = await existingMode(Dialog, scene);
    if (!["force", "replace"].includes(mode)) return null;
  }
  inspectTiles(levels, scene.tiles, rect, warnings);
  const settings = await promptSettings(Dialog, levels, warnings, scene);
  if (!settings) return null;

  const old = new Set(mode === "replace" || (onlyDefault && mode === "new") ? existing.map(l => l.id) : []);
  const start = at(levels, scene.flags.levels.backgroundElevation);
  const promoted = new Set(levels.filter(l => l.main).map(l => l.main.id));
  const data = levelData(levels, start, existing, rect);
  const plan = await planSurfaces(levels, rect, settings, warnings,
    (i, name) => progress(0.05 + 0.5*i/levels.length, "analyze", { name }));
  const regions = regionsFor(levels, plan, settings, hasField("Region", "levels"));
  const previous = mode === "replace" ? [...scene.regions].filter(r => {
    if (r.flags?.world?.levelsMigration?.surface) return true;
    // Older versions named regions after their level. Avoid unrelated custom surfaces.
    const legacy = r.name?.match(/^(.+) Surface(?: #\d+)?$/);
    return legacy && existing.some(l => l.name === legacy[1]) &&
      r.behaviors.some(b => b.type === "defineSurface");
  }).map(r => r.id) : [];
  const report = { scene: scene.name, mode, settings, warnings, flags: {}, updated: {},
    levels: levels.length, initial: start.name, removedLevels: old.size, promoted: promoted.size,
    stairs: 0, surfaces: { alpha: 0, tile: 0, fallback: 0 }, removedSurfaces: previous.length };
  for (const { source, groups } of plan) report.surfaces[source] += groups.length;

  if (globalThis.canvas?.scene !== scene || !game.user.isGM) throw new Error(message("changed"));
  progress(0.6, "creating");
  const created = await scene.createEmbeddedDocuments("Level", data);
  for (const l of levels) {
    const doc = created.find(d => d.elevation.bottom === l.bottom && d.elevation.top === l.top);
    if (!doc?.id || (l.main && doc.background?.src !== l.main.texture.src)) {
      throw new Error(message("mapping"));
    }
    l.id = doc.id;
  }
  await batch(scene, "Level", visibility(levels, settings));
  progress(0.7, "objects");
  await reassign(scene, levels, old, promoted, report);
  for (let i = 0; i < regions.length; i += 10) {
    progress(0.85 + 0.08*i/regions.length, "surfaces");
    const chunk = regions.slice(i,i+10);
    const saved = await scene.createEmbeddedDocuments("Region", chunk);
    if (saved.length !== chunk.length) throw new Error(message("regionError"));
  }
  progress(0.95, "finishing");
  await scene.update({ initialLevel: start.id });
  if (previous.length) await scene.deleteEmbeddedDocuments("Region", previous);
  if (promoted.size) await scene.deleteEmbeddedDocuments("Tile", [...promoted]);
  if (old.size) await scene.deleteEmbeddedDocuments("Level", [...old]);
  await scene.setFlag("world", "levelsMigration", { version: 7, date: Date.now(), settings });
  return report;
}

export async function migrateLevels() {
  const scene = globalThis.canvas?.scene;
  const Dialog = globalThis.foundry?.applications?.api?.DialogV2;
  const notifications = globalThis.ui?.notifications;
  const problem = !globalThis.game?.user?.isGM ? "gm" : running ? "running" :
    !scene ? "scene" : !scene.levels?.contents || !Dialog ? "unavailable" : null;
  if (problem) {
    notifications?.error(message(problem));
    return null;
  }
  running = true;
  let note;
  function progress(pct, key, data) {
    try {
      const text = foundry.utils.escapeHTML(message(key, data));
      if (!note) note = notifications.info(text, { progress: true });
      note?.update?.({ pct, message: text });
    } catch {}
  }
  try {
    const report = await migrate(scene, Dialog, progress);
    if (report) {
      console.info(message("title"), report);
      progress(1, "done");
      notifications.info(foundry.utils.escapeHTML(message("summary", report) +
        (report.warnings.length ? " "+message("warnings") : "")));
    }
    return report;
  } catch (error) {
    console.error(message("title"), error);
    if (note) progress(1, "failed");
    notifications?.error(foundry.utils.escapeHTML(message("error", { error: error.message ?? error })));
    return null;
  } finally {
    running = false;
  }
}
