import { t } from "./core/i18n.mjs";
import { MODULE_ID } from "./core/module.mjs";

const collections = {
  tokens: "Token", tiles: "Tile", lights: "AmbientLight", sounds: "AmbientSound",
  drawings: "Drawing", notes: "Note", templates: "MeasuredTemplate", walls: "Wall", regions: "Region"
};

export function cuts(start, size, count) {
  if (!Number.isInteger(count) || count < 1 || count > 20 || !(size >= count)) {
    throw new Error(t("slice_invalid"));
  }
  return Array.from({ length: count + 1 }, (_, i) => start + Math.round(size * i / count));
}

export function cells({ xs, ys }) {
  return ys.slice(1).flatMap((bottom, row) => xs.slice(1).map((right, col) => ({
    row, col, left: xs[col], top: ys[row], right, bottom
  })));
}

function clipWall([x, y, x2, y2], { left, top, right, bottom }) {
  // Liang–Barsky clipping preserves the original wall direction.
  const dx = x2 - x, dy = y2 - y;
  let start = 0, end = 1;
  for (const [p, q] of [[-dx, x - left], [dx, right - x], [-dy, y - top], [dy, bottom - y]]) {
    if (!p && q < 0) return null;
    if (p < 0) start = Math.max(start, q / p);
    if (p > 0) end = Math.min(end, q / p);
    if (start >= end) return null;
  }
  const points = [start, end].flatMap(k => [Math.round(x + k * dx - left), Math.round(y + k * dy - top)]);
  return Math.hypot(points[2] - points[0], points[3] - points[1]) >= 2 ? points : null;
}

function translateShape(shape, { left, top, right, bottom }) {
  if (shape.rotation) return false;
  if (shape.points?.length) {
    for (let i = 0; i < shape.points.length; i += 2) {
      const x = shape.points[i], y = shape.points[i + 1];
      if (!(x >= left && x <= right && y >= top && y <= bottom)) return false;
    }
    shape.points = shape.points.map((v, i) => v - (i % 2 ? top : left));
    return true;
  }
  const { x, y, width, height } = shape;
  if (!(x >= left && y >= top && x + width <= right && y + height <= bottom)) return false;
  shape.x -= left;
  shape.y -= top;
  return true;
}

export function cellObject(type, doc, cell, ids) {
  const data = doc.toObject();
  delete data._id;
  if (type === "Token") {
    data.level = ids.get(data.level ?? doc.level);
    if (!data.level) return null;
  } else {
    const levels = [...(data.levels ?? doc.levels ?? [])];
    if (levels.length) {
      data.levels = levels.map(id => ids.get(id)).filter(Boolean);
      if (!data.levels.length) return null;
    }
  }
  if (type === "Wall") {
    data.c = clipWall(data.c, cell);
    if (!data.c) return null;
  } else if (type === "Region") {
    if (!data.shapes?.length || !data.shapes.every(shape => translateShape(shape, cell))) return null;
  } else {
    const { x, y } = data;
    if (!Number.isFinite(x) || !Number.isFinite(y) || x < cell.left || x >= cell.right ||
        y < cell.top || y >= cell.bottom) return null;
    data.x -= cell.left;
    data.y -= cell.top;
  }
  return data;
}

export function checkLevels(source, selected) {
  for (const { id, src } of selected) {
    const level = source.levels.get(id);
    if (!src || level?.background?.src !== src) throw new Error(t("slice_changed"));
    const { offsetX = 0, offsetY = 0, rotation = 0, scaleX = 1, scaleY = 1, fit } = level.textures ?? {};
    if (offsetX || offsetY || rotation || scaleX !== 1 || scaleY !== 1 || (fit && fit !== "fill")) {
      throw new Error(t("slice_transform", { name: level.name }));
    }
  }
}

export function directory(src, folder) {
  if (folder) return folder.replace(/\/+$/, "");
  const path = src.split(/[?#]/)[0];
  const last = path.lastIndexOf("/");
  if (/^(?:[a-z][\w+.-]*:|\/\/)/i.test(path) || last < 1) throw new Error(t("slice_folderError"));
  return path.slice(0, last);
}

function pixelCuts(axis, size) {
  return axis.map(v => Math.round((v - axis[0]) * size / (axis.at(-1) - axis[0])));
}

async function upload({ id, src, name }, grid, folder, run, Picker) {
  const path = directory(src, folder);
  const image = new Image();
  image.crossOrigin = "anonymous";
  image.src = src;
  try { await image.decode(); }
  catch { throw new Error(t("slice_image", { name })); }
  const pieces = cells({
    xs: pixelCuts(grid.xs, image.naturalWidth), ys: pixelCuts(grid.ys, image.naturalHeight)
  });
  if (pieces.some(c => c.left >= c.right || c.top >= c.bottom)) throw new Error(t("slice_small", { name }));
  let base = src.split(/[?#]/)[0].split("/").pop();
  try { base = decodeURIComponent(base); } catch {}
  base = base.replace(/\.[^.]+$/, "").replace(/[^\p{L}\p{N}_-]+/gu, "_").slice(0, 60) || "background";
  const bitmap = document.createElement("canvas");
  const paths = [];
  for (const { left, top, right, bottom, row, col } of pieces) {
    const w = bitmap.width = right - left;
    const h = bitmap.height = bottom - top;
    bitmap.getContext("2d").drawImage(image, left, top, w, h, 0, 0, w, h);
    const blob = await new Promise(resolve => bitmap.toBlob(resolve, "image/webp", 0.95));
    if (blob?.type !== "image/webp") throw new Error(t("slice_encode", { name }));
    const filename = `${base}_${run}_${id}_r${row + 1}_c${col + 1}.webp`;
    const file = new File([blob], filename, { type: blob.type });
    const result = await Picker.upload("data", path, file, {}, { notify: false });
    const url = typeof result === "string" ? result : result?.path;
    if (!url) throw new Error(t("slice_upload", { name: filename }));
    paths.push(url);
  }
  return paths;
}

async function createBatch(scene, type, data) {
  if (!data.length) return;
  const created = await scene.createEmbeddedDocuments(type, data);
  if (created.length !== data.length) {
    throw new Error(t("slice_partial", { name: scene.name, type, count: created.length, total: data.length }));
  }
}

function sliceLevel(level, src) {
  const data = level.toObject();
  delete data._id;
  data.background.src = src;
  if (data.foreground) data.foreground.src = null;
  if (data.fog) data.fog.src = null;
  data.textures = { ...data.textures, anchorX: 0.5, anchorY: 0.5, offsetX: 0, offsetY: 0,
    rotation: 0, scaleX: 1, scaleY: 1, fit: "fill" };
  data.flags ??= {};
  data.flags[MODULE_ID] = { ...data.flags[MODULE_ID], sourceLevelId: level.id };
  if (data.visibility) data.visibility.levels = [];
  return data;
}

async function makeScenes(source, levels, pieces, images, copyObjects) {
  const name = t("slice_folderName", { name: source.name });
  const parent = source.folder?.id ?? null;
  const folder = game.folders.find(f => f.type === "Scene" && f.name === name && (f.folder?.id ?? null) === parent)
    ?? await CONFIG.Folder.documentClass.create({ name, type: "Scene", folder: parent, color: "#e78342" });
  const base = source.toObject();
  for (const key of ["_id", "thumb", "sort", "initial"]) delete base[key];
  for (const key of Object.keys(collections)) if (key in base) base[key] = [];
  if (base.background) base.background.src = null;
  base.levels = [];
  for (const [i, cell] of pieces.entries()) {
    const target = await CONFIG.Scene.documentClass.create({
      ...foundry.utils.deepClone(base), folder: folder.id, padding: 0, active: false, navigation: false,
      name: `${source.name} [${cell.row + 1}, ${cell.col + 1}]`,
      width: cell.right - cell.left, height: cell.bottom - cell.top,
      levels: levels.map(level => sliceLevel(level, images.get(level.id)[i]))
    });
    const ids = new Map(target?.levels.contents.map(level =>
      [level.toObject().flags?.[MODULE_ID]?.sourceLevelId, level.id]));
    if (levels.some(level => !ids.get(level.id))) throw new Error(t("slice_mapping"));
    await target.updateEmbeddedDocuments("Level", levels.map(level => ({
      _id: ids.get(level.id),
      "visibility.levels": [...(level.visibility?.levels ?? [])].map(id => ids.get(id)).filter(Boolean)
    })));
    if (copyObjects) {
      for (const [key, type] of Object.entries(collections)) {
        const docs = source[key]?.contents ?? [];
        await createBatch(target, type, docs.map(doc => cellObject(type, doc, cell, ids)).filter(Boolean));
      }
    }
    ui.notifications.info(t("slice_progress", { count: i + 1, total: pieces.length, name: target.name }));
  }
}

export async function sliceScene({ source, selected, grid, settings, Picker }) {
  const verify = () => {
    const d = canvas.dimensions;
    if (!game.user.isGM || !canvas.ready || canvas.scene !== source ||
        d.sceneX !== grid.xs[0] || d.sceneY !== grid.ys[0] ||
        d.sceneWidth !== grid.xs.at(-1) - d.sceneX || d.sceneHeight !== grid.ys.at(-1) - d.sceneY) {
      throw new Error(t("slice_changed"));
    }
    checkLevels(source, selected);
  };
  verify();
  const run = Date.now().toString(36);
  const pieces = cells(grid);
  const images = new Map();
  ui.notifications.info(t("slice_loading", { count: selected.length * pieces.length }));
  for (const level of selected) {
    images.set(level.id, await upload(level, grid, settings.folder, run, Picker));
    ui.notifications.info(t("slice_uploaded", { name: level.name }));
  }
  verify();
  const levels = selected.map(({ id }) => source.levels.get(id));
  if (settings.mode === "scenes") return makeScenes(source, levels, pieces, images, settings.copyObjects);

  const tiles = levels.flatMap(level => pieces.map(({ left, top, right, bottom }, i) => ({
    texture: { src: images.get(level.id)[i], anchorX: 0, anchorY: 0, fit: "fill" },
    x: left, y: top, width: right - left, height: bottom - top,
    levels: [level.id], elevation: level.elevation?.bottom ?? 0,
    sort: -100, locked: true, hidden: false, alpha: 1
  })));
  await createBatch(source, "Tile", tiles);
  if (settings.deleteBackground) {
    verify();
    await source.updateEmbeddedDocuments("Level", levels.map(level => ({ _id: level.id, "background.src": null })));
  }
}
