// Map coordinates start at the top-left of the unpadded scene. Foundry rounds
// square-grid padding to whole cells, so grid intersections lie at shift + n * size.
export function fitGrid({ a, b, columns, rows, minSize }) {
  if (![columns, rows].every(n => Number.isSafeInteger(n) && n >= 0)
    || !(columns || rows) || !a || !b) return null;
  const dx = Math.abs(b.x - a.x), dy = Math.abs(b.y - a.y);
  // Least-squares fit to both spans, including the case of a single measured axis.
  const exact = (dx * columns + dy * rows) / (columns ** 2 + rows ** 2);
  const size = Math.round(exact);
  if (!Number.isSafeInteger(size) || size < minSize) return null;
  return { size, exact };
}

export function alignedShift(point, size, previous) {
  // Choose the equivalent offset closest to the previous one.
  return Math.round(point) + Math.round((previous - Math.round(point)) / size) * size;
}

export function alignmentPatch(scene, { size, shiftX, shiftY }, { GRID_MIN_SIZE, GRID_TYPES }) {
  if (![size, shiftX, shiftY].every(Number.isSafeInteger) || size < GRID_MIN_SIZE
    || size > Math.max(scene.width, scene.height)
    || ![GRID_TYPES.SQUARE, GRID_TYPES.GRIDLESS].includes(scene.grid.type)) return null;
  const patch = {};
  if (scene.grid.type !== GRID_TYPES.SQUARE) patch["grid.type"] = GRID_TYPES.SQUARE;
  if (size !== scene.grid.size) patch["grid.size"] = size;
  if (shiftX !== scene.shiftX) patch.shiftX = shiftX;
  if (shiftY !== scene.shiftY) patch.shiftY = shiftY;
  return patch;
}

export function sceneGeometry(scene) {
  return [scene.width, scene.height, scene.padding, scene.shiftX, scene.shiftY,
    scene.grid.type, scene.grid.size, scene.dimensions.sceneX, scene.dimensions.sceneY].join("/");
}
