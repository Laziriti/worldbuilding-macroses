import { t } from "../core/i18n.mjs";
import { cleanPath } from "../capture/video-settings.mjs";
import { formats } from "../capture/screenshots.mjs";

export const banner = (key, data) => t("banner_" + key, data);
export const WIDTH = 290;
export const HEIGHT = 70;
const fallback = "compendium-banner";
const clamp = (n, min, max) => Math.min(max, Math.max(min, n));

export function imageName(path) {
  try {
    return decodeURIComponent(path.split(/[?#]/)[0].split("/").pop()).replace(/\.[^.]+$/, "") || fallback;
  } catch {
    return fallback;
  }
}

export function filename(base, index, format) {
  const name = base.trim().replace(/\.(png|jpe?g|webp)$/i, "")
    .replace(/[\\/:*?"<>|\s_]+/g, "_").replace(/^\.+|\.+$/g, "") || fallback;
  const extension = format === "image/jpeg" ? "jpg" : format.slice(6);
  return `${name}_${String(index + 1).padStart(2, "0")}.${extension}`;
}

export function locationOf(picker, previous) {
  const source = picker?.activeSource ?? picker?.options?.activeSource ?? picker?.source ?? previous?.source ?? "data";
  const bucket = picker?.bucket ?? picker?.result?.bucket ?? picker?.options?.bucket
    ?? (previous?.source === source ? previous.bucket : null);
  return { source, bucket: source === "data" ? null : bucket };
}

export function preferences(saved, world) {
  const s = saved ?? {};
  const imagePath = typeof s.imagePath === "string" ? s.imagePath : "";
  return {
    imagePath,
    sourceLocation: locationOf(s.sourceLocation),
    destination: {
      ...locationOf(s.destination),
      path: typeof s.destination?.path === "string" ? cleanPath(s.destination.path) : `worlds/${world}`
    },
    count: clamp(Math.round(s.count ?? 5) || 1, 1, 50),
    baseName: typeof s.baseName === "string" && s.baseName ? s.baseName : imageName(imagePath),
    format: formats.has(s.format) ? s.format : "image/webp",
    quality: clamp(Math.round(s.quality ?? 92) || 10, 10, 100),
    copyPathsToClipboard: s.copyPathsToClipboard !== false
  };
}

export function cropArea({ naturalWidth: w, naturalHeight: h }, count, zoom, center = {}) {
  const scale = Math.max(WIDTH / w, HEIGHT * count / h) * clamp(zoom, 1, 6);
  const width = Math.min(w, WIDTH / scale);
  const height = Math.min(h, HEIGHT * count / scale);
  const x = clamp((center.x ?? w / 2) - width / 2, 0, w - width);
  const y = clamp((center.y ?? h / 2) - height / 2, 0, h - height);
  return { x, y, width, height };
}

export function paint(canvas, image, crop) {
  const ctx = canvas.getContext("2d");
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(image, crop.x, crop.y, crop.width, crop.height, 0, 0, canvas.width, canvas.height);
  return ctx;
}

export function preview(canvas, image, crop, count) {
  const ratio = window.devicePixelRatio || 1;
  const scale = Math.min(630 / WIDTH, 420 / (HEIGHT * count));
  const width = WIDTH * scale;
  const height = HEIGHT * count * scale;
  const pixels = Math.round(width * ratio);
  const rows = Math.round(height * ratio);
  if (canvas.width !== pixels || canvas.height !== rows) {
    canvas.width = pixels;
    canvas.height = rows;
    canvas.style.width = width + "px";
    canvas.style.setProperty("--banner-aspect", width / height);
  }
  const ctx = paint(canvas, image, crop);
  ctx.save();
  ctx.scale(pixels / width, rows / height);
  const step = height / count;
  ctx.font = "bold 11px sans-serif";
  ctx.textBaseline = "middle";
  for (let i = 0; i < count; i++) {
    const y = i * step;
    if (i) {
      ctx.fillStyle = "#000b";
      ctx.fillRect(0, y - 1.5, width, 3);
      ctx.fillStyle = "white";
      ctx.fillRect(0, y - 0.5, width, 1);
    }
    if (step >= 18) {
      ctx.fillStyle = "#000b";
      ctx.fillRect(4, y + step / 2 - 8, 24, 16);
      ctx.fillStyle = "white";
      ctx.fillText(String(i + 1), 9, y + step / 2);
    }
  }
  ctx.restore();
}

export async function* slices(image, crop, { count, format, quality, baseName }) {
  const full = document.createElement("canvas");
  full.width = WIDTH;
  full.height = HEIGHT * count;
  paint(full, image, crop);
  const part = document.createElement("canvas");
  part.width = WIDTH;
  part.height = HEIGHT;
  const ctx = part.getContext("2d");
  for (let i = 0; i < count; i++) {
    ctx.clearRect(0, 0, WIDTH, HEIGHT);
    if (format === "image/jpeg") {
      ctx.fillStyle = "#1a1a1a";
      ctx.fillRect(0, 0, WIDTH, HEIGHT);
    }
    ctx.drawImage(full, 0, i * HEIGHT, WIDTH, HEIGHT, 0, 0, WIDTH, HEIGHT);
    const blob = await new Promise(resolve => part.toBlob(resolve, format, quality / 100));
    if (blob?.type !== format) throw new Error(banner("encode"));
    yield new File([blob], filename(baseName, i, format), { type: format });
  }
}

export function bannerLines(paths) {
  return paths.map(path => `"banner": ${JSON.stringify(path)}`).join("\n");
}
