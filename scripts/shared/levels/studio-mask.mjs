import { fail, tick } from "./studio-ui.mjs";

function encodeMask(mask, width, height, name) {
  const bytes = new Uint8Array(mask.length + 1);
  let offset = 0, bit = 0, length = 0;
  function write(n) {
    while (n >= 128) {
      bytes[offset++] = (n & 127) | 128;
      n >>>= 7;
    }
    bytes[offset++] = n;
  }
  for (const value of mask) {
    if (value !== bit) {
      write(length);
      bit = value;
      length = 0;
    }
    length++;
  }
  write(length);
  const chunks = [];
  for (let i = 0; i < offset; i += 8192) {
    chunks.push(String.fromCharCode(...bytes.subarray(i, Math.min(i + 8192, offset))));
  }
  return { format: "NLS-MASK", version: 1, encoding: "rle-varint-base64",
    width, height, name, data: btoa(chunks.join("")), savedAt: new Date().toISOString() };
}

function decodeMask(record) {
  const { format, version, encoding, width, height, data } = record ?? {};
  if (format !== "NLS-MASK" || version !== 1 || encoding !== "rle-varint-base64" ||
      ![width, height].every(n => Number.isInteger(n) && n > 0 && n <= 4096) ||
      typeof data !== "string" || data.length > 24 * 1024 ** 2) fail("invalidMask");
  let bytes;
  try { bytes = atob(data); } catch { fail("invalidMask"); }
  const mask = new Uint8Array(width * height);
  let pos = 0, bit = 0, length = 0, shift = 0;
  for (let i = 0; i < bytes.length; i++) {
    const byte = bytes.charCodeAt(i);
    length += (byte & 127) << shift;
    if (byte & 128) {
      shift += 7;
      if (shift > 21) fail("invalidMask");
      continue;
    }
    if ((!length && i !== 0) || pos + length > mask.length) fail("invalidMask");
    if (bit) mask.fill(1, pos, pos + length);
    pos += length;
    bit ^= 1;
    length = shift = 0;
  }
  if (shift || pos !== mask.length) fail("invalidMask");
  return { mask, width, height };
}

function applyMask(target, w, h, { mask, width, height }, mode) {
  for (let y = 0; y < h; y++) {
    const row = Math.floor((y + 0.5) * height / h) * width;
    for (let x = 0; x < w; x++) {
      const bit = mask[row + Math.floor((x + 0.5) * width / w)];
      if (mode === "replace" || bit) target[y * w + x] = mode === "subtract" ? 0 : bit;
    }
  }
}

// Summed-area tables keep the cost per pixel independent of the radius.
function integral(values, w, h) {
  const stride = w + 1;
  const sums = new Uint32Array(stride * (h + 1));
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) {
      row += values[y * w + x];
      const i = y * stride + x + 1;
      sums[i + stride] = sums[i] + row;
    }
  }
  return sums;
}

async function compareAreas(a, b, w, h, { tolerance, radius, guard, minArea, borderOnly }, alive = () => true) {
  const n = w * h;
  const diff = new Uint8Array(n), invalid = new Uint8Array(n), bad = new Uint8Array(n);
  for (let i = 0, j = 0; i < n; i++, j += 4) {
    invalid[i] = a[j + 3] < 250 || b[j + 3] < 250;
    diff[i] = Math.max(Math.abs(a[j] - b[j]), Math.abs(a[j + 1] - b[j + 1]), Math.abs(a[j + 2] - b[j + 2]));
    bad[i] = diff[i] > tolerance * 2;
  }
  const sums = integral(diff, w, h), errors = integral(bad, w, h), alpha = integral(invalid, w, h);
  const mask = new Uint8Array(n);
  for (const [pass, r] of [radius, guard].entries()) {
    if (pass && !r) break;
    const selected = pass ? integral(mask, w, h) : null;
    for (let y = 0; y < h; y++) {
      const top = Math.max(0, y - r), bottom = Math.min(h, y + r + 1);
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        if (invalid[i] || bad[i] || (selected && !mask[i])) continue;
        const left = Math.max(0, x - r), right = Math.min(w, x + r + 1);
        const area = (bottom - top) * (right - left);
        const start = top * (w + 1), end = bottom * (w + 1);
        const sum = s => s[end + right] - s[end + left] - s[start + right] + s[start + left];
        mask[i] = selected ? sum(selected) === area :
          !sum(alpha) && sum(sums) <= tolerance * area && sum(errors) <= 0.02 * area;
      }
      if (!(y % 128)) {
        await tick();
        if (!alive()) return null;
      }
    }
  }
  const queue = new Uint32Array(n);
  let work = 0, tail;
  function visit(i) {
    if (mask[i] !== 1) return;
    mask[i] = 2;
    queue[tail++] = i;
  }
  for (let seed = 0; seed < n; seed++) {
    if (mask[seed] !== 1) continue;
    tail = 0;
    visit(seed);
    let border = false;
    for (let head = 0; head < tail; head++) {
      const i = queue[head], x = i % w;
      if (!x || x === w - 1 || i < w || i >= n - w) border = true;
      if (x) visit(i - 1);
      if (x < w - 1) visit(i + 1);
      if (i >= w) visit(i - w);
      if (i < n - w) visit(i + w);
      if (!(++work % 250000)) {
        await tick();
        if (!alive()) return null;
      }
    }
    if (tail < minArea || (borderOnly && !border)) {
      for (let j = 0; j < tail; j++) mask[queue[j]] = 0;
    }
  }
  for (let i = 0; i < n; i++) mask[i] >>= 1;
  return mask;
}

export { encodeMask, decodeMask, applyMask, compareAreas };
