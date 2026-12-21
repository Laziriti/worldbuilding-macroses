const minLength = 5;
const cross = (a, b) => a.x * b.y - a.y * b.x;
const delta = (a, b) => ({ x: b.x - a.x, y: b.y - a.y });
const inside = t => t >= 0 && t <= 1;

function split(a, b, point) {
  const offset = delta(a.start, b.start);
  const det = cross(a.dir, b.dir);
  if (!det) {
    if (cross(offset, a.dir)) return;
    // Collinear overlap. Each endpoint inside the other wall becomes a cut.
    for (const [wall, other] of [[a, b], [b, a]]) {
      for (const p of [other.start, other.end]) {
        const t = wall.dir.x ? (p.x - wall.start.x) / wall.dir.x : (p.y - wall.start.y) / wall.dir.y;
        if (inside(t)) wall.cuts.set(p, t);
      }
    }
    return;
  }
  const t = cross(offset, b.dir) / det;
  const u = cross(offset, a.dir) / det;
  if (!inside(t) || !inside(u)) return;
  const p = point(a.start.x + t * a.dir.x, a.start.y + t * a.dir.y);
  a.cuts.set(p, t);
  b.cuts.set(p, u);
}

function graph(walls) {
  const vertices = new Map();
  function point(x, y) {
    x = Math.round(x);
    y = Math.round(y);
    const key = x + "," + y;
    if (!vertices.has(key)) vertices.set(key, { x, y, neighbors: new Set() });
    return vertices.get(key);
  }
  const lines = [];
  for (const { c } of walls) {
    if (c?.length !== 4 || !c.every(Number.isFinite)) continue;
    const start = point(c[0], c[1]), end = point(c[2], c[3]);
    const dir = delta(start, end);
    if (Math.hypot(dir.x, dir.y) < minLength) continue;
    lines.push({ start, end, dir, cuts: new Map([[start, 0], [end, 1]]),
      left: Math.min(start.x, end.x), right: Math.max(start.x, end.x),
      low: Math.min(start.y, end.y), high: Math.max(start.y, end.y) });
  }
  lines.sort((a, b) => a.left - b.left);
  for (const [i, a] of lines.entries()) {
    for (let j = i + 1; j < lines.length && lines[j].left <= a.right; j++) {
      const b = lines[j];
      if (a.low <= b.high && b.low <= a.high) split(a, b, point);
    }
    const cuts = [...a.cuts.keys()].sort((p, q) => a.cuts.get(p) - a.cuts.get(q));
    for (let k = 1; k < cuts.length; k++) {
      const p = cuts[k - 1], q = cuts[k];
      if (Math.hypot(p.x - q.x, p.y - q.y) < minLength) continue;
      p.neighbors.add(q);
      q.neighbors.add(p);
    }
  }
  return vertices.values();
}

export function wallRooms(walls, sceneArea) {
  const vertices = [...graph(walls)];
  let segments = 0;
  for (const p of vertices) {
    const angle = q => Math.atan2(q.y - p.y, q.x - p.x);
    const around = [...p.neighbors].sort((a, b) => angle(a) - angle(b));
    segments += around.length;
    // For each incoming edge take the previous neighbor in angular order.
    p.next = new Map(around.map((q, i) => [q, around.at(i - 1)]));
  }
  const rooms = [];
  for (const start of vertices) {
    for (const neighbor of start.neighbors) {
      if (!start.next.has(neighbor)) continue;
      let prev = neighbor, current = start;
      const path = [], indices = new Map();
      while (true) {
        // A return to a vertex closes a ring or doubles back along a dead end.
        if (indices.has(current)) {
          const ring = path.splice(indices.get(current));
          for (const p of ring) indices.delete(p);
          if (ring.length >= 3 && ring.length <= 1000) {
            const area = ring.reduce((sum, p, i) => sum + cross(p, ring[(i + 1) % ring.length]), 0) / 2;
            // Exterior walks have the opposite winding.
            if (area >= 500 && area < sceneArea * 0.85) {
              rooms.push({ area, points: ring.flatMap(p => [p.x, p.y]) });
            }
          }
        }
        if (!current.next.has(prev)) break;
        indices.set(current, path.length);
        path.push(current);
        const next = current.next.get(prev);
        current.next.delete(prev);
        prev = current;
        current = next;
      }
    }
  }
  return { segments: segments / 2, rooms: rooms.sort((a, b) => a.area - b.area) };
}
