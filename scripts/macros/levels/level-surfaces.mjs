import { t } from "../../shared/core/i18n.mjs";
import { inspectLevels } from "../../shared/levels/level-editor.mjs";
import { surfaceDialog } from "../../shared/levels/surface-dialog.mjs";
import { alphaGroups, tileGroups } from "../../shared/levels/level-surfaces.mjs";
import { levelTiles } from "../../shared/walls/wall-fill.mjs";
import { prepareMap } from "../../shared/walls/wall-map.mjs";

const text = (key, data) => t("ls_" + key, data);
let running = false;

function wallMask(scene, level, rect, image, thickness) {
  const walls = (scene.walls?.contents ?? []).filter(wall => {
    const ids = Array.from(wall.levels ?? []);
    return wall.move > 0 && (!ids.length || ids.includes(level.id));
  });
  if (!walls.length) return;
  const mask = document.createElement("canvas");
  mask.width = image.width;
  mask.height = image.height;
  const ctx = mask.getContext("2d");
  const sx = mask.width / rect.width, sy = mask.height / rect.height;
  ctx.lineWidth = thickness;
  ctx.lineCap = "round";
  ctx.beginPath();
  for (const { c: [x, y, u, v] } of walls) {
    ctx.moveTo((x - rect.x)*sx, (y - rect.y)*sy);
    ctx.lineTo((u - rect.x)*sx, (v - rect.y)*sy);
  }
  ctx.stroke();
  return ctx.getImageData(0, 0, mask.width, mask.height).data;
}

async function shapesFor(scene, level, rect, settings) {
  if (settings.surfaceMode === "fullRect") return [];
  const background = level.background?.src;
  const tiles = levelTiles(scene, level);
  if (tiles.length > 1) {
    const main = tiles.findIndex(tile => tile.width * tile.height >= 0.85 * rect.width * rect.height);
    if (main >= 0) tiles.splice(main, 1);
  }
  if (settings.surfaceMode === "tile") {
    return tileGroups(tiles, settings.edgePadding * Math.max(rect.width, rect.height) / 2048);
  }
  const { image, failed } = await prepareMap(scene, level, scene.dimensions,
    { tiles: background ? false : tiles, scale: 1, alphaBlur: 2 }, new AbortController().signal);
  if (failed) throw new Error("Cannot read level images: " + level.name);
  if (!image) return [];
  const barriers = settings.separateByWalls ? wallMask(scene, level, rect, image, settings.wallThickness) : null;
  return alphaGroups(image, rect, settings.separateByWalls ? { ...settings, separationStrength: 0 } : settings, barriers);
}

function regions(levels, level, groups, settings) {
  const { bottom, top } = level.elevation;
  const range = settings.surfaceRange;
  const placement = settings.surfacePlacement;
  return groups.map((shapes, i) => ({
    name: t("lm_surface", { name: level.name }) + (groups.length > 1 ? " #" + (i + 1) : ""),
    color: "#28c4cc", visibility: globalThis.CONST?.REGION_VISIBILITY?.LAYER ?? 4, locked: true,
    elevation: { bottom: range === "top" ? top : bottom, top: range === "bottom" ? bottom : top, topInclusive: true },
    levels: levels.map(l => l.id), shapes,
    flags: { "worldbuilding-macroses": { surfaceLevel: level.id } },
    behaviors: [{
      type: "defineSurface", name: t("lm_surfacePlacement_" + placement), disabled: false,
      system: {
        placement, light: settings.enableLight, move: settings.enableMove,
        sight: settings.enableSight, sound: settings.enableSound, occlusion: settings.enableOcclusion,
        exposure: settings.autoExposure && level === levels.at(-1)
      }
    }]
  }));
}

function signature(scene) {
  const { sceneX, sceneY, sceneWidth, sceneHeight } = scene.dimensions;
  return JSON.stringify([sceneX, sceneY, sceneWidth, sceneHeight,
    scene.levels.contents.map(l => [l.id, l.elevation.bottom, l.elevation.top])]);
}

function replacementIds(scene, settings) {
  return inspectLevels(scene).regions.filter(r => r.surface &&
    (settings.targetMode === "all" || (!r.ambiguous && r.owner === settings.targetLevel))).map(r => r.id);
}

async function generate(scene, Dialog) {
  const levels = [...scene.levels.contents].sort((a, b) => a.elevation.bottom - b.elevation.bottom);
  const initial = signature(scene);
  const settings = await surfaceDialog(Dialog, scene, levels, inspectLevels(scene).totals.surfaces);
  if (!settings) return null;
  const all = settings.targetMode === "all";
  const targets = levels.filter(l => all || l.id === settings.targetLevel);
  const remove = settings.deleteExisting ? replacementIds(scene, settings) : [];
  const { sceneX: x, sceneY: y, sceneWidth: width, sceneHeight: height } = scene.dimensions;
  const rect = { x, y, width, height };
  const data = [], fallback = [];
  ui.notifications.info(t("lm_surfaces"));
  for (const level of targets) {
    const groups = await shapesFor(scene, level, rect, settings);
    if (!groups.length) {
      if (settings.surfaceMode !== "fullRect") fallback.push(level.name);
      groups.push([{ type: "rectangle", ...rect, rotation: 0, hole: false }]);
    }
    data.push(...regions(levels, level, groups, settings));
  }
  const counts = { count: data.length, remove: remove.length, fallback: fallback.length };
  if (remove.length || fallback.length) {
    const escape = foundry.utils.escapeHTML;
    const confirmed = await Dialog.confirm({
      window: { title: text("title") }, rejectClose: false, defaultYes: false,
      content: "<p>" + escape(text("confirm", counts)) + "</p>" + escape(fallback.join(", "))
    });
    if (!confirmed) return null;
  }

  function checkScene() {
    if (!game.user.isGM || canvas.scene !== scene || signature(scene) !== initial || !data.length) {
      throw new Error("Scene or levels changed");
    }
  }
  const created = [];
  try {
    for (let i = 0; i < data.length; i += 10) {
      checkScene();
      const batch = data.slice(i, i + 10);
      const docs = await scene.createEmbeddedDocuments("Region", batch);
      created.push(...docs.map(doc => doc.id));
      if (docs.length !== batch.length) throw new Error("Incomplete region batch");
    }
    checkScene();
    if (remove.length) {
      const current = new Set(replacementIds(scene, settings));
      if (remove.some(id => !current.has(id))) throw new Error("Surface assignment changed");
    }
  } catch (error) {
    if (created.length) await scene.deleteEmbeddedDocuments("Region", created);
    throw error;
  }
  if (remove.length) {
    const deleted = await scene.deleteEmbeddedDocuments("Region", remove);
    if (deleted.length !== remove.length) throw new Error("Incomplete region deletion");
  }
  ui.notifications.info(text("done", counts));
  return { created: created.length, deleted: remove.length, fallback };
}

export async function createLevelSurfaces() {
  const { game, canvas, ui, foundry } = globalThis;
  const scene = canvas?.scene;
  const Dialog = foundry?.applications?.api?.DialogV2;
  const warning = !game?.user?.isGM ? "gm" : running ? "busy" :
    !scene?.levels?.contents?.length || !scene.dimensions || !scene.createEmbeddedDocuments || !Dialog ? "scene" : null;
  if (warning) {
    ui?.notifications?.warn(text(warning));
    return null;
  }
  running = true;
  try {
    return await generate(scene, Dialog);
  } catch (error) {
    console.error("createLevelSurfaces", error);
    ui.notifications.error(text("failed"));
    return null;
  } finally {
    running = false;
  }
}
