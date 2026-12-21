import { boundaries, simplify } from "../walls/wall-fill.mjs";

const pause = () => new Promise(resolve => setTimeout(resolve, 0));

// Signed radius: expand towards zeros or shrink towards ones. Compute squared
// Euclidean distances by taking the lower envelope of parabolas on each axis.
function offset(mask, w, h, radius) {
  if (!radius) return mask;
  const n = Math.max(w, h);
  const sites = new Int32Array(n);
  const starts = new Float64Array(n);
  const values = new Float64Array(n);
  const dist = new Float32Array(mask.length);
  const source = Number(radius > 0);
  for (let i = 0; i < mask.length; i++) dist[i] = mask[i] === source ? 0 : 1e8;

  function transform(base, stride, length) {
    let k = 0;
    sites[0] = 0;
    starts[0] = -Infinity;
    values[0] = dist[base];
    for (let q = 1; q < length; q++) {
      values[q] = dist[base + q * stride];
      let start;
      while (true) {
        const p = sites[k];
        start = (values[q] - values[p] + q*q - p*p) / (2 * (q-p));
        if (start > starts[k]) break;
        k--;
      }
      sites[++k] = q;
      starts[k] = start;
    }
    let j = 0;
    for (let q = 0; q < length; q++) {
      while (j < k && starts[j+1] < q) j++;
      dist[base + q * stride] = values[sites[j]] + (q - sites[j]) ** 2;
    }
  }

  for (let y = 0; y < h; y++) transform(y*w, 1, w);
  for (let x = 0; x < w; x++) transform(x, w, h);
  const out = new Uint8Array(mask.length);
  for (let i = 0; i < out.length; i++) out[i] = dist[i] <= radius*radius ? source : 1-source;
  return out;
}

// Label eroded islands, grow them simultaneously over the original mask,
// then pick up any isolated objects that vanished during erosion.
function* components(mask, w, h, { separationStrength, trashFilter, edgePadding }, barriers) {
  const seeds = barriers ? mask.slice() : offset(mask, w, h, -separationStrength);
  if (barriers) {
    for (let i = 0; i < seeds.length; i++) if (barriers[4*i+3]) seeds[i] = 0;
  }
  const labels = new Uint32Array(mask.length);
  const queue = new Uint32Array(mask.length);
  let count = 0, tail = 0;
  function flood(grid, head) {
    function visit(i, label) {
      if (!grid[i] || labels[i]) return;
      labels[i] = label;
      queue[tail++] = i;
    }
    while (head < tail) {
      const i = queue[head++], label = labels[i];
      if (i % w) visit(i-1, label);
      if (i % w !== w-1) visit(i+1, label);
      if (i >= w) visit(i-w, label);
      if (i < grid.length-w) visit(i+w, label);
    }
  }
  function discover(grid) {
    for (let i = 0; i < grid.length; i++) {
      if (!grid[i] || labels[i]) continue;
      labels[i] = ++count;
      queue[tail++] = i;
      flood(grid, tail-1);
    }
  }
  discover(seeds);
  if (separationStrength || barriers) {
    flood(mask, 0);
    discover(mask);
  }
  // Reuse the queue as a linked list per label to avoid storing coordinate pairs.
  const heads = new Int32Array(count+1).fill(-1);
  const sizes = new Uint32Array(count+1);
  for (let i = 0; i < mask.length; i++) {
    const id = labels[i];
    if (!id) continue;
    sizes[id]++;
    queue[i] = heads[id] + 1;
    heads[id] = i;
  }
  const pad = Math.max(0, edgePadding) + 2;
  for (let id = 1; id <= count; id++) {
    if (sizes[id] < trashFilter) continue;
    let x = w, y = h, right = 0, bottom = 0;
    for (let i = heads[id]; i >= 0; i = queue[i]-1) {
      const u = i % w, v = Math.floor(i/w);
      x = Math.min(x, u);
      y = Math.min(y, v);
      right = Math.max(right, u+1);
      bottom = Math.max(bottom, v+1);
    }
    x = Math.max(0, x-pad);
    y = Math.max(0, y-pad);
    const width = Math.min(w, right+pad)-x, height = Math.min(h, bottom+pad)-y;
    const crop = new Uint8Array(width*height);
    for (let i = heads[id]; i >= 0; i = queue[i]-1) {
      crop[(Math.floor(i/w)-y)*width + i%w-x] = 1;
    }
    yield { x, y, width, height, grid: offset(crop, width, height, edgePadding) };
  }
}

function contains(path, [x, y]) {
  let inside = false;
  let [a, b] = path.at(-1);
  for (const [u, v] of path) {
    if ((v > y) !== (b > y) && x < u + (a-u)*(y-v)/(b-v)) inside = !inside;
    a = u;
    b = v;
  }
  return inside;
}

export async function alphaGroups({ width, height, data }, rect, settings, barriers) {
  let mask = new Uint8Array(width*height);
  for (let i = 0; i < mask.length; i++) mask[i] = Number(data[4*i+3] > 15);
  for (const radius of [1, 10, -10, -1, 1]) {
    await pause();
    mask = offset(mask, width, height, radius);
  }
  const groups = [];
  let processed = 0;
  for (const crop of components(mask, width, height, settings, barriers)) {
    const outers = [], holes = [];
    for (const path of boundaries(crop.grid, crop.width, crop.height, 0)) {
      let area = 0;
      let [a,b] = path.at(-1);
      for (const [x,y] of path) {
        area += a*y - b*x;
        a = x;
        b = y;
      }
      const reduced = simplify([...path], 1).slice(0, -1);
      const points = (reduced.length >= 3 ? reduced : path).flatMap(([x,y]) => [
        Math.round(rect.x + (crop.x+x)*rect.width/width),
        Math.round(rect.y + (crop.y+y)*rect.height/height)
      ]);
      const shape = { type: "polygon", points, hole: area < 0 };
      if (area < 0) holes.push({ path, shape });
      else if (area >= 6) outers.push({ path, area, shapes: [shape] });
    }
    outers.sort((a,b) => a.area-b.area);
    for (const hole of holes) {
      outers.find(o => contains(o.path, hole.path[0]))?.shapes.push(hole.shape);
    }
    for (const outer of outers) groups.push(outer.shapes);
    if (++processed % 5 === 0) await pause();
  }
  return groups;
}

async function compose(tiles, rect, scale, cache, warnings) {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(rect.width*scale));
  canvas.height = Math.max(1, Math.round(rect.height*scale));
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.filter = "blur(2px)";
  let rendered = false;
  for (const tile of tiles) {
    const { src, scaleX = 1, scaleY = 1 } = tile.texture;
    ctx.save();
    try {
      if (!cache.has(src)) {
        const image = new Image();
        image.crossOrigin = "anonymous";
        image.src = src;
        await image.decode();
        cache.set(src, image);
      }
      const w = Math.abs(tile.width)*scale, h = Math.abs(tile.height)*scale;
      ctx.translate((tile.x-rect.x)*scale+w/2, (tile.y-rect.y)*scale+h/2);
      ctx.rotate((tile.rotation ?? 0)*Math.PI/180);
      ctx.scale(Math.sign(scaleX) || 1, Math.sign(scaleY) || 1);
      ctx.drawImage(cache.get(src), -w/2, -h/2, w, h);
      rendered = true;
    } catch (error) {
      warnings.push(src + " — " + error.message);
    } finally {
      ctx.restore();
    }
  }
  return rendered && ctx.getImageData(0, 0, canvas.width, canvas.height);
}

export function tileGroups(tiles, pad) {
  const groups = [];
  for (const tile of tiles) {
    const width = Math.abs(tile.width)+2*pad, height = Math.abs(tile.height)+2*pad;
    if (width < 1 || height < 1) continue;
    groups.push([{ type: "rectangle", x: tile.x-pad, y: tile.y-pad, width, height,
      rotation: tile.rotation ?? 0, hole: false }]);
  }
  return groups;
}

export async function planSurfaces(levels, rect, settings, warnings, progress) {
  const scale = 2048 / Math.max(rect.width, rect.height);
  const pad = settings.edgePadding / scale;
  const cache = new Map(), plan = [];
  for (const [i, level] of levels.entries()) {
    progress(i, level.name);
    await pause();
    let groups = [];
    if (settings.surfaceMode === "tile") {
      const tiles = level.tiles.includes(level.main) ? [level.main] : level.tiles;
      groups = tileGroups(tiles, pad);
    } else if (level.tiles.length) {
      const image = await compose(level.tiles, rect, scale, cache, warnings);
      if (image) groups = await alphaGroups(image, rect, settings);
    }
    plan.push({
      source: groups.length ? settings.surfaceMode : "fallback",
      groups: groups.length ? groups : [[{ type: "rectangle", ...rect, rotation: 0, hole: false }]]
    });
  }
  return plan;
}
