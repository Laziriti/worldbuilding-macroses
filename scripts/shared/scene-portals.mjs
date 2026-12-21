import { MODULE_ID } from "./core/module.mjs";
import { t } from "./core/i18n.mjs";

export const MATT = "monks-active-tiles";
export const GRAPH = "scenePortalManagerGraph";
const FLAG = "scenePortalManager";
const LEGACY = "scene-portal-manager";
export const defaults = {
  width: 180, height: 180, image: "icons/svg/door-exit.svg", trigger: "click",
  placement: "bottom", duplicateMode: "update", relocate: false, removeStale: false,
  allowPaused: true, locked: true
};
export const choices = {
  trigger: ["click", "dblclick"], placement: ["bottom", "top", "left", "right"],
  duplicateMode: ["update", "skip"]
};

const finite = value => Number.isFinite(Number(value)) ? Number(value) : 0;
export const clampZoom = value => Math.max(0.2, Math.min(3.5, finite(value) || 1));
const values = collection => Array.from(collection?.values?.() ?? collection?.contents ?? collection ?? []);

export function portalOptions(input = {}) {
  const result = { ...defaults };
  for (const [key, fallback] of Object.entries(defaults)) {
    const value = input?.[key];
    if (choices[key]) {
      if (choices[key].includes(value)) result[key] = value;
    } else if (typeof fallback === "number") {
      result[key] = Math.round(Math.max(20, Math.min(3000, finite(value) || fallback)));
    } else if (typeof value === "boolean" && typeof fallback === "boolean") result[key] = value;
    else if (key === "image" && typeof value === "string") result.image = value.trim() || fallback;
  }
  return result;
}

export function savedGraph(user, systemId) {
  return user.getFlag(MODULE_ID, GRAPH) ?? user.flags?.[systemId]?.[GRAPH] ?? user.flags?.[LEGACY]?.graph;
}

export function levels(scene) {
  return values(scene?.levels).sort((a, b) => finite(a.sort) - finite(b.sort)
    || finite(a.elevation?.bottom) - finite(b.elevation?.bottom));
}

// A pair is represented by a single arrow, even when imported as two opposite routes.
export function connect(edges, from, to, both = false) {
  if (!from || !to || from === to) return false;
  const edge = edges.find(e => (e.from === from && e.to === to) || (e.from === to && e.to === from));
  if (edge) {
    if (edge.bidirectional || (!both && edge.from === from)) return false;
    edge.bidirectional = true;
  } else edges.push({ id: from + "->" + to, from, to, bidirectional: both });
  return true;
}

export function restoreGraph(data, scenes) {
  if (!Array.isArray(data?.nodes) || !Array.isArray(data.connections ?? [])) {
    throw new Error(t("portal_invalid"));
  }
  const nodes = new Map(), aliases = new Map(), connections = [];
  let missing = 0;
  for (const item of data.nodes) {
    if (!item || !(item.sceneId || item.id || item.sceneUuid)) throw new Error(t("portal_invalid"));
    const scene = scenes.get(item.sceneId ?? item.id) ?? scenes.get(/^Scene\.([^.]+)$/.exec(item.sceneUuid)?.[1]);
    const list = levels(scene);
    const level = list.find(l => l.id === item.levelId) ?? list[0];
    if (!scene || !level) { missing++; continue; }
    for (const id of [item.id, item.sceneId, scene.id]) if (id) aliases.set(id, scene.id);
    if (!nodes.has(scene.id)) nodes.set(scene.id, { scene, level, x: finite(item.x), y: finite(item.y) });
  }
  for (const edge of data.connections ?? []) {
    if (!edge?.from || !edge.to) throw new Error(t("portal_invalid"));
    connect(connections, aliases.get(edge.from), aliases.get(edge.to), edge.bidirectional === true);
  }
  const camera = { x: finite(data.camera?.x), y: finite(data.camera?.y), zoom: clampZoom(data.camera?.zoom) };
  return { nodes, connections, camera, options: portalOptions(data.options), missing };
}

export function snapshot({ nodes, connections, camera, options }) {
  return {
    version: 4, savedAt: new Date().toISOString(),
    nodes: Array.from(nodes.values(), ({ scene, level, x, y }) => ({
      id: scene.id, sceneId: scene.id, sceneUuid: scene.uuid, sceneName: scene.name,
      levelId: level.id, levelName: level.name, x, y
    })),
    connections: connections.map(edge => ({ ...edge })), camera: { ...camera }, options: { ...options }
  };
}

export function directions(edges) {
  const routes = new Map();
  const add = (from, to) => routes.set(from + "->" + to, { from, to });
  for (const edge of edges) {
    add(edge.from, edge.to);
    if (edge.bidirectional) add(edge.to, edge.from);
  }
  return routes;
}

export function portalPosition(scene, index, { width, height, placement }) {
  const d = scene.dimensions ?? {};
  const rect = d.sceneRect ?? d.rect ?? {};
  const x = finite(d.sceneX ?? rect.x), y = finite(d.sceneY ?? rect.y);
  const w = d.sceneWidth ?? rect.width ?? scene.width ?? d.width ?? 4000;
  const h = d.sceneHeight ?? rect.height ?? scene.height ?? d.height ?? 3000;
  const pad = Math.max(20, finite(scene.grid?.size) || 100);
  const gap = Math.max(20, Math.round(pad / 2));
  const vertical = ["left", "right"].includes(placement);
  const count = Math.max(1, Math.floor(((vertical ? h : w) - 2 * pad + gap) / ((vertical ? height : width) + gap)));
  const row = Math.floor(index / count), col = index % count;
  const dx = pad + (vertical ? row : col) * (width + gap);
  const dy = pad + (vertical ? col : row) * (height + gap);
  return {
    x: Math.round(x + (placement === "right" ? w - width - dx : dx)),
    y: Math.round(y + (placement === "bottom" ? h - height - dy : dy))
  };
}

function tileData(source, target, level, key, options) {
  const data = {
    width: options.width, height: options.height, rotation: 0, hidden: false, alpha: 1,
    locked: options.locked, elevation: finite(level.elevation?.bottom),
    texture: { src: options.image, fit: "fill", tint: "#ffffff", anchorX: 0.5, anchorY: 0.5,
      offsetX: 0, offsetY: 0, scaleX: 1, scaleY: 1, rotation: 0, alphaThreshold: 0.75 },
    flags: {
      [MODULE_ID]: { [FLAG]: {
        managed: true, version: 4, documentType: "matt-scene-portal", key,
        sourceScene: source.id, sourceLevel: level.id, targetScene: target.id, targetName: target.name
      } },
      [MATT]: {
        active: true, record: false, restriction: "gm", controlled: "all", trigger: [options.trigger],
        allowpaused: options.allowPaused, usealpha: false, pointer: true, vision: true, chance: 100,
        name: t("portal_name", { from: source.name, to: target.name }), files: [],
        actions: [{ id: foundry.utils.randomID(), action: "scene",
          data: { sceneid: { id: "Scene." + target.id }, activate: false, showto: "trigger" } }]
      }
    }
  };
  const fields = globalThis.CONFIG?.Tile?.documentClass?.schema?.fields;
  if (fields?.levels || fields?.has?.("levels")) data.levels = [level.id];
  return data;
}

function managedKey(tile, systemId) {
  const flags = tile.flags;
  const data = flags?.[MODULE_ID]?.[FLAG] ?? flags?.[systemId]?.[FLAG] ?? flags?.[LEGACY];
  if (data?.managed !== true || (data.documentType && data.documentType !== "matt-scene-portal")) return null;
  return data.key || (data.sourceScene && data.targetScene ? data.sourceScene + "->" + data.targetScene : "");
}

export function planPortals({ scenes, systemId, graph, removeAll = false }) {
  const routes = removeAll ? new Map() : directions(graph.connections);
  const existing = new Map(), removals = new Map(), writes = [], indices = new Map();
  let skipped = 0;
  for (const scene of values(scenes)) {
    const ids = [];
    for (const tile of values(scene.tiles)) {
      const key = managedKey(tile, systemId);
      if (key === null) continue;
      if (routes.get(key)?.from === scene.id && !existing.has(key)) existing.set(key, tile);
      else if (removeAll || graph.options.removeStale) ids.push(tile.id);
    }
    if (ids.length) removals.set(scene, ids);
  }
  for (const [key, { from, to }] of routes) {
    const scene = scenes.get(from), target = scenes.get(to);
    const level = levels(scene).find(l => l.id === graph.nodes.get(from)?.level.id);
    if (!scene || !target || !level) throw new Error(t("portal_missingLevel"));
    const options = graph.options;
    const index = indices.get(from) ?? 0;
    indices.set(from, index + 1);
    const tile = existing.get(key);
    if (tile && options.duplicateMode === "skip") { skipped++; continue; }
    const data = tileData(scene, target, level, key, options);
    if (tile) data._id = tile.id;
    if (!tile || options.relocate) Object.assign(data, portalPosition(scene, index, options));
    writes.push({ scene, target, data });
  }
  return { writes, removals, skipped };
}

export async function applyPortals({ writes, removals, skipped }, progress) {
  const result = { created: 0, updated: 0, skipped, removed: 0, errors: [] };
  for (const { scene, target, data } of writes) {
    progress?.(scene, target);
    try {
      if (data._id) {
        await scene.updateEmbeddedDocuments("Tile", [data]);
        result.updated++;
      } else {
        await scene.createEmbeddedDocuments("Tile", [data]);
        result.created++;
      }
    } catch (error) {
      result.errors.push({ scene: scene.name, target: target.name, error });
    }
  }
  // Keep old routes if a replacement failed.
  if (!result.errors.length) {
    for (const [scene, ids] of removals) {
      try {
        await scene.deleteEmbeddedDocuments("Tile", ids);
        result.removed += ids.length;
      } catch (error) {
        result.errors.push({ scene: scene.name, error });
      }
    }
  }
  return result;
}
