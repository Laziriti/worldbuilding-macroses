const contents = collection => Array.from(collection?.contents ?? collection ?? []);

function matchLevel(levels, { bottom, top } = {}) {
  if (bottom == null || top == null || bottom > top) return;
  const exact = levels.find(l => l.bottom === bottom && l.top === top);
  if (exact) return exact;
  if (bottom === top) {
    const boundary = levels.find(l => l.bottom === bottom) ?? levels.find(l => l.top === bottom);
    if (boundary) return boundary;
  }
  return levels.find(l => bottom >= l.bottom && top <= l.top);
}

export function planSurfaceLevels(scene, mode) {
  const levels = contents(scene.levels).map(({ id, name, elevation, visibility }) => ({
    id, name, bottom: elevation.bottom, top: elevation.top, visible: contents(visibility?.levels)
  }));
  const all = levels.map(l => l.id);
  const presence = new Map(levels.map(l => [l.id, new Set([l.id])]));
  for (const viewer of levels) {
    for (const id of viewer.visible) presence.get(id)?.add(viewer.id);
  }

  const rows = [], updates = [];
  for (const region of contents(scene.regions)) {
    if (!contents(region.behaviors).some(b => b.type === "defineSurface")) continue;
    const level = matchLevel(levels, region.elevation);
    const next = mode === "all" ? all : level ? [...presence.get(level.id)] : null;
    const current = contents(region.levels);
    const changed = next !== null && (current.length !== next.length || next.some(id => !current.includes(id)));
    rows.push({ id: region.id, name: region.name, levelId: level?.id, current, next, changed });
    if (changed) updates.push({ _id: region.id, levels: next });
  }
  return { levels, rows, updates };
}
