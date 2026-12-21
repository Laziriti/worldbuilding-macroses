const EPS = 1e-6;
const equal = (a, b) => a != null && b != null && Math.abs(a - b) <= EPS;
const contents = collection => collection?.contents ?? Array.from(collection ?? []);
const normalize = name => name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

const objects = [
  ["tiles", "Tile", "objects"], ["lights", "AmbientLight", "objects"],
  ["sounds", "AmbientSound", "objects"], ["tokens", "Token", "tokens"],
  ["templates", "MeasuredTemplate", "templates"], ["notes", "Note", "notes"]
];

function range(doc) {
  const { bottom, top } = doc.elevation ?? {};
  return { id: doc.id, name: doc.name || doc.id,
    bottom: Number.isFinite(bottom) ? bottom : null, top: Number.isFinite(top) ? top : null };
}

function relation(region, level) {
  if (equal(region.bottom, level.bottom) && equal(region.top, level.top)) return "full";
  if (equal(region.bottom, region.top)) {
    if (equal(region.bottom, level.bottom)) return "floor";
    if (equal(region.top, level.top)) return "ceiling";
  }
  return "custom";
}

function assignSurface(region, levels) {
  const match = (level, ambiguous = false) => ({ level, ambiguous, relation: relation(region, level) });
  if (region.ids.length === 1) return match(levels.find(l => l.id === region.ids[0]));
  const full = levels.filter(l => relation(region, l) === "full");
  if (full.length === 1) return match(full[0]);

  const name = normalize(region.name);
  const named = levels.filter(level => {
    const key = normalize(level.name);
    return key && (name === key || name.startsWith(key + " ") || (" " + name).includes(" " + key + " surface"));
  }).sort((a, b) => normalize(b.name).length - normalize(a.name).length);
  if (named.length) return match(named[0], named.length > 1);

  let points = levels.filter(l => ["floor", "ceiling"].includes(relation(region, l)));
  const restricted = points.filter(l => region.ids.includes(l.id));
  if (restricted.length) points = restricted;
  if (points.length === 1) return match(points[0]);
  const floors = points.filter(l => relation(region, l) === "floor");
  return floors.length === 1 ? match(floors[0], true) : null;
}

// Resolve against all original levels, including unchanged neighbors.
function atElevation(levels, value) {
  if (!Number.isFinite(value)) return null;
  return levels.find(l => value >= l.bottom - EPS && value < l.top - EPS)
    ?? levels.findLast(l => equal(l.top, value));
}

function objectLevel(model, doc, type) {
  const { levels, byId } = model;
  if (type === "Token" && doc.level) return byId.get(doc.level.id ?? doc.level);
  const ids = contents(doc.levels).filter(id => byId.has(id));
  return ids.length === 1 ? byId.get(ids[0]) : atElevation(levels, doc.elevation);
}

export function inspectLevels(scene) {
  const levels = contents(scene.levels).map(doc => ({
    ...range(doc), sort: doc.sort ?? 0, surfaces: [], counts: { walls: 0 }
  })).sort((a, b) => a.bottom - b.bottom || a.sort - b.sort || a.name.localeCompare(b.name));
  const byId = new Map(levels.map(l => [l.id, l]));
  const regions = contents(scene.regions).map(doc => {
    const types = contents(doc.behaviors).map(b => b.type ?? b._source?.type);
    const region = { ...range(doc), locked: doc.locked, topInclusive: doc.elevation?.topInclusive !== false,
      ids: contents(doc.levels).filter(id => byId.has(id)),
      stair: types.some(type => /change.?level|stair|teleportToken/i.test(type)),
      surface: types.includes("defineSurface") };
    if (region.surface) {
      const source = byId.get(doc.flags?.["worldbuilding-macroses"]?.surfaceLevel);
      const assignment = source && region.ids.length !== 1
        ? { level: source, relation: relation(region, source) } : assignSurface(region, levels);
      if (assignment) {
        region.owner = assignment.level.id;
        region.ambiguous = Boolean(assignment.ambiguous);
        assignment.level.surfaces.push({ name: region.name, relation: assignment.relation, ambiguous: assignment.ambiguous });
      }
    }
    return region;
  });
  const stairs = regions.filter(r => r.stair && r.bottom !== null && r.top !== null);
  const walls = contents(scene.walls);
  for (const wall of walls) {
    const ids = contents(wall.levels);
    for (const level of ids.length ? ids.map(id => byId.get(id)) : levels) {
      if (level) level.counts.walls++;
    }
  }
  const totals = { levels: levels.length, surfaces: regions.filter(r => r.surface).length,
    assigned: regions.filter(r => r.owner).length, stairs: stairs.length, walls: walls.length };
  totals.unassigned = totals.surfaces - totals.assigned;
  for (const [key, type] of objects) {
    const docs = contents(scene[key]);
    totals[key] = docs.length;
    for (const level of levels) level.counts[key] = 0;
    for (const doc of docs) {
      const level = objectLevel({ levels, byId }, doc, type);
      if (level) level.counts[key]++;
    }
  }
  return { scene, levels, byId, regions, stairs, totals,
    lockedTiles: contents(scene.tiles).filter(d => d.locked).length,
    lockedRegions: regions.filter(r => r.locked).length };
}

export function validateRanges(rows) {
  const errors = [], overlaps = [], changed = [];
  const levels = [];
  for (const row of rows) {
    const { source, bottom, top } = row;
    if (!Number.isFinite(bottom) || !Number.isFinite(top)) errors.push({ row, key: "number" });
    else if (source.stair ? bottom > top : bottom >= top - EPS) {
      errors.push({ row, key: source.stair ? "badStair" : "badLevel" });
    } else {
      if (!source.stair) levels.push(row);
      if (!equal(bottom, source.bottom) || !equal(top, source.top)) changed.push(row);
    }
  }
  levels.sort((a, b) => a.bottom - b.bottom);
  for (const [i, a] of levels.entries()) {
    for (let j = i + 1; j < levels.length && levels[j].bottom < a.top - EPS; j++) {
      overlaps.push({ a: a.source.name, b: levels[j].source.name });
    }
  }
  return { errors, overlaps, changed };
}

function remap(value, { source, bottom, top }, proportional = true) {
  if (value === null) return null;
  if (!proportional) return value + (bottom - source.bottom);
  if (equal(value, source.bottom)) return bottom;
  if (equal(value, source.top)) return top;
  return bottom + (value - source.bottom) / (source.top - source.bottom) * (top - bottom);
}

function boundary(value, row) {
  return remap(value, row, value >= row.source.bottom - EPS && value <= row.source.top + EPS);
}

export function cascade(model, delta) {
  const rows = model.levels.map((source, i) => ({
    source, bottom: source.bottom + delta * i, top: source.top + delta * (i + 1)
  }));
  const changes = new Map(rows.map(row => [row.source.id, row]));
  for (const source of model.stairs) {
    const bound = source.ids.length === 1 && changes.get(source.ids[0]);
    const base = bound || changes.get(atElevation(model.levels, source.bottom)?.id);
    function move(value) {
      const local = changes.get(atElevation(model.levels, value)?.id);
      const row = base && value >= base.source.bottom && value <= base.source.top ? base : local ?? base;
      return row ? boundary(value, row) : value;
    }
    rows.push({ source, bottom: move(source.bottom), top: move(source.top) });
  }
  return rows;
}

export function planUpdates(model, changed, options) {
  const levels = new Map(), stairs = new Map(), batches = new Map(), counts = {};
  function add(type, key, id, elevation) {
    if (!batches.has(type)) batches.set(type, []);
    batches.get(type).push({ _id: id, elevation });
    counts[key] = (counts[key] ?? 0) + 1;
  }
  for (const row of changed) {
    const { source, bottom, top } = row;
    if (source.stair) stairs.set(source.id, row);
    else {
      levels.set(source.id, row);
      if (options.levels) add("Level", "levels", source.id, { bottom, top });
    }
  }
  for (const region of model.regions) {
    const manual = options.stairs && stairs.get(region.id);
    const key = manual ? "stairs" : region.surface ? "surfaces" : "regions";
    if (!manual && !region.surface && (region.stair || region.ids.length !== 1)) continue;
    const row = manual || levels.get(region.surface ? region.owner : region.ids[0]);
    if (!options[key] || !row) continue;
    const bottom = manual ? row.bottom : boundary(region.bottom, row);
    const top = manual ? row.top : boundary(region.top, row);
    if (bottom === region.bottom && top === region.top) continue;
    if (bottom !== null && top !== null && bottom > top) return { invalid: region.name };
    add("Region", key, region.id, { bottom, top, topInclusive: region.topInclusive });
  }
  for (const [key, type, option] of objects) {
    if (!options[option]) continue;
    for (const doc of contents(model.scene[key])) {
      if (!Number.isFinite(doc.elevation)) continue;
      const row = levels.get(objectLevel(model, doc, type)?.id);
      if (!row) continue;
      const elevation = remap(doc.elevation, row, options.proportional);
      if (!Number.isFinite(elevation)) return { invalid: doc.name || doc.id };
      if (!equal(elevation, doc.elevation)) add(type, key, doc.id, elevation);
    }
  }
  return { batches, counts };
}

export function rangesCurrent(model, batches) {
  const { scene, levels, regions } = model;
  const liveLevels = contents(scene.levels);
  const same = (original, current) => original && current &&
    original.bottom === current.bottom && original.top === current.top;
  if (liveLevels.length !== levels.length ||
    liveLevels.some(doc => !same(model.byId.get(doc.id), range(doc)))) return false;
  if (!batches.has("Region")) return true;
  const before = new Map(regions.map(r => [r.id, r]));
  const live = new Map(contents(scene.regions).map(doc => [doc.id, doc]));
  return batches.get("Region").every(({ _id }) => {
    const doc = live.get(_id);
    return doc && same(before.get(_id), range(doc)) &&
      before.get(_id).topInclusive === (doc.elevation?.topInclusive !== false);
  });
}

export async function writeUpdates(scene, batches) {
  for (const [type, updates] of batches) {
    for (let i = 0; i < updates.length; i += 100) {
      await scene.updateEmbeddedDocuments(type, updates.slice(i, i + 100), { diff: true, recursive: true });
    }
  }
}
