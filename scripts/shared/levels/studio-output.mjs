import { FLAG, backup, text, label, field, select, option, input, status, number, confirm, fail, tick } from "./studio-ui.mjs";
import { safeName } from "./studio-library.mjs";
import { signature } from "./studio-builder.mjs";
import { surface } from "./studio-drawing.mjs";

function outputHTML({ format = "webp", quality = 95, destination = "source",
  folder = `worlds/${game.world.id}/level-cuts`, prefix = "", suffix = "-cut" } = {}) {
  return `<div class="nls-row">
    ${select("format", option("webp", "WebP", format) + option("png", "PNG", format))}
    ${field("quality", quality, 'type="number" min="1" max="100"')}
    <input type="range" min="1" max="100" name="qualityRange" value="${Number(quality)}">
    ${select("destination", ["source","folder"].map(k => option(k, text(k + "Dest"), destination)).join(""))}
    ${field("folder", folder)}</div>
    <div class="nls-row">${field("prefix", prefix)}${field("suffix", suffix)}</div>
    <p class="nls-path"></p><p>${label("outputHelp")}</p>`;
}

function outputPlan(src, { format, folder, destination, prefix, suffix }, stamp) {
  if (!["png", "webp"].includes(format)) fail("formatError");
  const parts = src.split(/[?#]/)[0].split("/");
  let file = parts.pop();
  try { file = decodeURIComponent(file); } catch { if (destination === "source") fail("pathError"); }
  if (destination === "source") {
    try { folder = parts.map(p => decodeURIComponent(p)).join("/"); } catch { fail("pathError"); }
    if (/^(?:[a-z][\w+.-]*:|[\\/])/i.test(src) || /[\\/]/.test(file)) fail("pathError");
    folder = folder.replace(/^\.\//, "");
  } else {
    folder = folder.trim().replace(/\/+$/, "");
    if (!folder) fail("pathError");
  }
  if (/^\/|[:\\]|(?:^|\/)\.\.(?:\/|$)|%(?:2e|2f|5c)/i.test(folder)) fail("pathError");
  const stem = safeName(file.replace(/\.[^.]+$/, "")).slice(0, 100) || "map";
  const filename = `${safeName(prefix).slice(0, 60)}${stem}${safeName(suffix).slice(0, 60)}-${stamp}.${format}`;
  return { folder, filename, format };
}

async function encode(image, layer, format, quality) {
  const ctx = surface(image.naturalWidth, image.naturalHeight);
  try {
    ctx.drawImage(image, 0, 0);
    ctx.globalCompositeOperation = "destination-out";
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(layer, 0, 0, ctx.canvas.width, ctx.canvas.height);
    const mime = "image/" + format;
    const blob = await new Promise(resolve => ctx.canvas.toBlob(resolve, mime, quality));
    if (blob?.type !== mime) fail("formatError");
    return blob;
  } finally {
    ctx.canvas.width = ctx.canvas.height = 1;
  }
}

function output({ root, dialog, remember, action, sceneID, levelID, expectedSrc, transform,
  sourceSrc, image, ready, selection, alive }) {
  const keys = ["destination","format","folder","prefix","suffix"];
  const get = k => input(root, k);
  const plan = stamp => outputPlan(sourceSrc, Object.fromEntries(keys.map(k => [k, get(k).value])), stamp);
  function preview() {
    get("folder").parentElement.hidden = get("destination").value === "source";
    const path = root.querySelector(".nls-path");
    try {
      const { folder, filename } = plan(text("unique"));
      path.textContent = [folder, filename].filter(Boolean).join("/");
    } catch (error) { path.textContent = error.message; }
  }
  preview();
  for (const k of keys) get(k).oninput = () => { remember("output." + k, get(k).value); preview(); };
  for (const k of ["quality", "qualityRange"]) get(k).oninput = () => {
    if (!get(k).value) return;
    const q = Math.max(1, Math.min(100, Number(get(k).value)));
    get("quality").value = get("qualityRange").value = q;
    remember("output.quality", q);
  };
  function live() {
    const level = game.scenes.get(sceneID)?.levels?.get(levelID);
    if (!level || level.background?.src !== expectedSrc || signature(level) !== transform) fail("stale");
    return level;
  }
  action("save", async () => {
    ready();
    live();
    const { percent, layer } = selection();
    if (percent > 90 && (!await confirm("almost", { percent: percent.toFixed(1) }) || !alive())) return;
    const { folder, filename, format } = plan(`${Date.now()}-${foundry.utils.randomID().slice(0, 6)}`);
    const quality = format === "png" ? 1 : number(get("quality").value, "quality", 1, 100) / 100;
    const picker = foundry.applications.apps?.FilePicker ?? globalThis.FilePicker;
    const fp = picker?.implementation ?? picker;
    if (!fp?.browse || !fp.upload) fail("unavailable");
    status(root, text("preparing"));
    try { await fp.browse("data", folder); }
    catch {
      if (!folder || !fp.createDirectory) fail("pathError");
      await fp.createDirectory("data", folder);
    }
    await tick();
    if (!alive()) return;
    const blob = await encode(image, layer, format, quality);
    if (!alive()) return;
    live();
    status(root, text("upload", { size: (blob.size / 1048576).toFixed(1) }));
    const file = new File([blob], filename, { type: blob.type });
    const result = await fp.upload("data", folder, file, {}, { notify: false });
    if (!result?.path) fail("uploadError");
    const path = result.path;
    try {
      if (!alive()) return ui.notifications.warn(label("orphan", { path }));
      const level = live(), old = backup(level);
      await level.update({ "background.src": path, [`flags.world.${FLAG}`]: {
        ...old, originalSrc: old.originalSrc || sourceSrc, previousSrc: expectedSrc,
        generatedSrc: path, updatedAt: new Date().toISOString(), exportFormat: format
      } });
    } catch (error) {
      ui.notifications.warn(label("orphan", { path }));
      throw error;
    }
    ui.notifications.info(label("updated"));
    await dialog.close();
  });
}

export { outputHTML, outputPlan, output };
