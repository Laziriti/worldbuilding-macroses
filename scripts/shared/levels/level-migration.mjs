import { t } from "../core/i18n.mjs";

export const message = (key, data) => t("lm_" + key, data);
export const defaultId = "defaultLevel0000";
const number = (v, fallback) => v == null || v === "" || Number.isNaN(Number(v)) ? fallback : Number(v);

export function parseLevels(raw, warnings) {
  const levels = [];
  for (const entry of raw) {
    const [low, high, label] = Array.isArray(entry) ? entry : [];
    const bottom = number(low, NaN);
    let top = number(high, NaN);
    if (!Number.isFinite(bottom) || !(top > bottom)) {
      warnings.push(message("invalid", { entry: JSON.stringify(entry) }));
      continue;
    }
    if (top === Infinity) {
      top = bottom + 10000;
      warnings.push(message("infinite", { bottom, top }));
    }
    if (levels.some(l => l.bottom === bottom && l.top === top)) {
      warnings.push(message("duplicate", { bottom, top }));
      continue;
    }
    const name = String(label ?? "").trim() || message("unnamed", { bottom, top });
    levels.push({ name, bottom, top, tiles: [], count: 0, near: 0, main: null });
  }
  levels.sort((a,b) => a.bottom-b.bottom || a.top-b.top);
  for (let i = 1; i < levels.length; i++) {
    const a = levels[i-1], b = levels[i];
    if (a.top !== b.bottom) warnings.push(message(a.top > b.bottom ? "overlap" : "gap",
      { a: a.name, b: b.name, top: a.top, bottom: b.bottom }));
  }
  return levels;
}

export function at(levels, elevation) {
  return levels[Math.max(0, levels.findLastIndex(l => l.bottom <= number(elevation, 0)))];
}

export function rangeIds(levels, doc, policy) {
  const wall = policy === "wall";
  const flags = wall ? doc.flags["wall-height"] : doc.flags?.levels;
  const bottom = wall ? number(flags.bottom, -Infinity) : number(flags?.rangeBottom, number(doc.elevation, 0));
  const top = number(wall ? flags.top : flags?.rangeTop, policy === "own" ? null : Infinity);
  if (top !== null && top > bottom) {
    const matches = levels.filter(l => bottom < l.top && top > l.bottom);
    if (matches.length === levels.length) return [];
    if (matches.length) return matches.map(l => l.id);
  }
  return [at(levels, bottom).id];
}

const video = src => /\.(webm|mp4|m4v|ogv|mov)([?#]|$)/i.test(src);

export function inspectTiles(levels, tiles, rect, warnings) {
  for (const tile of tiles) {
    const l = at(levels, tile.elevation);
    l.count++;
    const { src, tint, scaleX = 1, scaleY = 1 } = tile.texture ?? {};
    const image = src && !tile.hidden && !video(src);
    if (image && !tile.flags?.levels?.noCollision) l.tiles.push(tile);
    const white = tint == null || Number(tint) === 0xffffff || String(tint).toLowerCase() === "#ffffff";
    if (image && white && scaleX > 0 && scaleY > 0 && (tile.alpha ?? 1) >= 0.99 &&
        (tile.rotation ?? 0) % 360 === 0 && Math.abs(tile.x-rect.x) <= 2 && Math.abs(tile.y-rect.y) <= 2 &&
        Math.abs(Math.abs(tile.width)-rect.width) <= 2 && Math.abs(Math.abs(tile.height)-rect.height) <= 2) {
      if (!l.main || (tile.sort ?? 0) < (l.main.sort ?? 0)) l.main = tile;
    } else if (Math.abs(tile.width*tile.height) >= rect.width*rect.height*0.85) l.near++;
  }
  for (const l of levels) {
    if (l.near) warnings.push(message("near", { name: l.name, count: l.near }));
  }
}

export function levelData(levels, start, existing, rect) {
  const original = existing.find(l => l.id === defaultId)?.toObject();
  return levels.map((level, i) => {
    const { name, bottom, top, main } = level;
    const match = existing.find(l => l.id !== defaultId &&
      l.elevation.bottom === bottom && l.elevation.top === top);
    const old = match?.toObject() ?? (level === start ? original : null);
    const background = old?.background ?? { color: original?.background?.color ?? "#232432", src: null };
    // A previous migration may already have removed the source tile.
    if (!main && match && background.src && !video(background.src)) {
      level.main = { ...rect, texture: { src: background.src } };
      level.tiles.push(level.main);
    }
    return {
      name, elevation: { bottom, top }, sort: i * 100000,
      background: main ? { color: background.color, src: main.texture.src } : background,
      foreground: old?.foreground ?? { src: null }, fog: old?.fog ?? { src: null },
      textures: old?.textures ?? { anchorX: 0.5, anchorY: 0.5, offsetX: 0, offsetY: 0,
        fit: "fill", scaleX: 1, scaleY: 1, rotation: 0 },
      visibility: { levels: [] }
    };
  });
}

export function visibility(levels, settings) {
  return levels.map((l,i) => ({
    _id: l.id,
    visibility: { levels: levels.filter((other,j) =>
      i !== j && settings.visibilityMode !== "self" &&
      (settings.visibilityMode !== "adjacent" || Math.abs(i-j) === 1) &&
      (!settings.undergroundIsolation || (l.bottom < 0) === (other.bottom < 0))
    ).map(other => other.id) }
  }));
}

export function regionsFor(levels, plan, settings, hasLevels) {
  return plan.flatMap(({ groups }, i) => {
    const { name, bottom, top } = levels[i];
    const range = settings.surfaceRange;
    const elevation = { bottom: range === "top" ? top : bottom,
      top: range === "bottom" ? bottom : top, topInclusive: range !== "full" };
    return groups.map((shapes, j) => ({
      name: message("surface", { name }) + (groups.length > 1 ? " #" + (j+1) : ""),
      color: "#28c4cc", elevation, visibility: globalThis.CONST?.REGION_VISIBILITY?.LAYER ?? 0,
      locked: true, ...(hasLevels ? { levels: [] } : {}), shapes,
      flags: { world: { levelsMigration: { surface: true, version: 7 } } },
      behaviors: [{
        name: message("surfacePlacement_" + settings.surfacePlacement), type: "defineSurface", disabled: false,
        system: { placement: settings.surfacePlacement, light: true, move: true, sight: true,
          sound: true, occlusion: true, exposure: i === levels.length-1 }
      }]
    }));
  });
}
