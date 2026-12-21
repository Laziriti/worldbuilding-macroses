export const wallTypes = {
  terrain: { move: 20, light: 10, sight: 10, sound: 10 },
  normal: { move: 20, light: 20, sight: 20, sound: 20 },
  invisible: { move: 20, light: 0, sight: 0, sound: 0 },
  ethereal: { move: 0, light: 20, sight: 20, sound: 0 }
};

export function levelTiles(scene, level) {
  return (scene.tiles?.contents ?? []).filter(tile => {
    if (tile.hidden || !tile.texture?.src || tile.alpha === 0) return false;
    const ids = Array.from(tile.levels ?? []);
    if (ids.length) return ids.includes(level.id);
    const z = tile.elevation ?? 0;
    return z >= level.elevation.bottom && z < level.elevation.top;
  }).sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0));
}

function hsl(r, g, b) {
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const d = max - min, l = (max + min) / 510;
  if (!d) return [0, 0, l * 100];
  const h = max === r ? (g - b) / d : max === g ? 2 + (b - r) / d : 4 + (r - g) / d;
  return [(h * 60 + 360) % 360, 100 * d / (255 * (1 - Math.abs(2 * l - 1))), l * 100];
}

function fill({ data, width, height }, x, y, tolerance, metric) {
  const seed = y * width + x;
  const mask = new Uint8Array(width * height);
  if (data[4 * seed + 3] < 30) return { mask, count: 0 };
  const color = i => metric === "hsl" ? hsl(data[i], data[i+1], data[i+2]) : [data[i], data[i+1], data[i+2]];
  const [a, b, c] = color(4 * seed);
  const queue = new Uint32Array(mask.length);
  let count = 1;
  queue[0] = seed;
  mask[seed] = 1;
  function visit(i) {
    if (mask[i] || data[4*i+3] < 30) return;
    const [u, v, w] = color(4 * i);
    const hue = Math.abs(u - a);
    const distance = metric === "hsl"
      ? Math.min(hue, 360 - hue) ** 2 + ((v-b)*0.5) ** 2 + ((w-c)*0.3) ** 2
      : (u-a) ** 2 + (v-b) ** 2 + (w-c) ** 2;
    if (distance > tolerance ** 2) return;
    mask[i] = 1;
    queue[count++] = i;
  }
  for (let head = 0; head < count; head++) {
    const i = queue[head];
    if (i % width) visit(i-1);
    if (i % width < width-1) visit(i+1);
    if (i >= width) visit(i-width);
    if (i < mask.length-width) visit(i+width);
  }
  return { mask, count };
}

// Each lattice vertex stores outgoing edges E, S, W, N, with the fill on the right.
export function* boundaries(mask, width, height, minLength = 15) {
  const stride = width + 1;
  const edges = new Uint8Array(stride * (height + 1));
  const steps = [1, stride, -1, -stride];
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i]) continue;
    const p = i + Math.floor(i / width);
    if (!mask[i-width]) edges[p] |= 1;
    if (i % width === width-1 || !mask[i+1]) edges[p+1] |= 2;
    if (!mask[i+width]) edges[p+stride+1] |= 4;
    if (i % width === 0 || !mask[i-1]) edges[p+stride] |= 8;
  }
  for (let start = 0; start < edges.length; start++) {
    while (edges[start]) {
      let p = start, direction = 31 - Math.clz32(edges[p]), length = 0;
      const points = [];
      do {
        points.push([p % stride, Math.floor(p / stride)]);
        do {
          edges[p] &= ~(1 << direction);
          p += steps[direction];
          length++;
        } while (p !== start && edges[p] === (1 << direction));
        const right = (direction + 1) % 4;
        direction = edges[p] & (1 << right) ? right : (direction + 3) % 4;
      } while (p !== start);
      if (length >= minLength) yield points;
    }
  }
}

// Douglas-Peucker on a closed path. Use an explicit stack for detailed maps.
export function simplify(points, epsilon) {
  const last = points.length;
  points.push(points[0]);
  const keep = new Uint8Array(last + 1);
  keep[0] = keep[last] = 1;
  const ranges = [[0, last]];
  while (ranges.length) {
    const [start, end] = ranges.pop();
    const [x, y] = points[start];
    const dx = points[end][0] - x, dy = points[end][1] - y;
    let best = epsilon ** 2, split;
    for (let i = start + 1; i < end; i++) {
      const u = points[i][0] - x, v = points[i][1] - y;
      const ratio = Math.max(0, Math.min(1, (u*dx + v*dy) / (dx*dx + dy*dy || 1)));
      const d = (u - ratio*dx) ** 2 + (v - ratio*dy) ** 2;
      if (d > best) { best = d; split = i; }
    }
    if (split !== undefined) {
      keep[split] = 1;
      ranges.push([start, split], [split, end]);
    }
  }
  return points.filter((_, i) => keep[i]);
}

export function traceWalls(image, dim, point, { tolerance, metric, simplifyBy }) {
  const { width, height } = image;
  const sx = dim.sceneWidth / width, sy = dim.sceneHeight / height;
  const x = Math.floor((point.x - dim.sceneX) / sx), y = Math.floor((point.y - dim.sceneY) / sy);
  const segments = [];
  if (!(x >= 0 && x < width && y >= 0 && y < height)) return { count: 0, segments };
  const { mask, count } = fill(image, x, y, tolerance, metric);
  let loops = 0;
  if (count >= 20) {
    for (const boundary of boundaries(mask, width, height)) {
      const path = [];
      const vertices = simplify(boundary, simplifyBy);
      vertices.pop(); // Close after rounding and merging short edges.
      for (const [px, py] of vertices) {
        const a = Math.round(dim.sceneX + px * sx), b = Math.round(dim.sceneY + py * sy);
        const prev = path.at(-1);
        if (!prev || Math.hypot(a-prev[0], b-prev[1]) >= 2) path.push([a, b]);
      }
      while (path.length >= 3 && Math.hypot(path.at(-1)[0]-path[0][0], path.at(-1)[1]-path[0][1]) < 2) path.pop();
      if (path.length < 3) continue;
      path.push(path[0]);
      loops++;
      for (let i = 1; i < path.length; i++) segments.push([...path[i-1], ...path[i]]);
    }
  }
  return { count, loops, segments };
}
