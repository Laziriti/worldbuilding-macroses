import { t } from "../../shared/core/i18n.mjs";
import { canUpload, cleanPath, escape } from "../../shared/capture/video-settings.mjs";
import { formats } from "../../shared/capture/screenshots.mjs";
import {
  banner, bannerLines, cropArea, HEIGHT, imageName, locationOf, preferences, preview, slices, WIDTH
} from "../../shared/assets/banner.mjs";

function content() {
  const text = key => escape(banner(key));
  const common = key => escape(t(key));
  const path = (key, title) => `<div class="path">
    <label>${title}<input type="text" name="${key}" readonly></label>
    <button type="button" name="pick-${key}" title="${title}"><i class="fas fa-folder-open"></i>${common("video_browse")}</button>
  </div>`;
  return `
    <fieldset>
      <div class="settings">
        ${path("image", text("source"))}
        ${path("folder", common("video_folder"))}
        <small>${common("shot_storage")} · <span class="storage"></span></small>
        <label>${text("count")}<input type="number" name="count" min="1" max="50"></label>
        <label>${common("video_prefix")}<input name="baseName" type="text" placeholder="compendium-banner"></label>
        <label>${common("video_format")}<select name="format">
          ${Array.from(formats, ([type, name]) => `<option value="${type}">${escape(name)}</option>`).join("")}
        </select></label>
        <label>${common("shot_quality")}<input name="quality" type="number" min="10" max="100"></label>
        <label class="copy"><input type="checkbox" name="copy">${text("copy")}</label>
      </div>
      <div class="preview">
        <strong>${text("preview")}</strong>
        <div class="stage"><span>${text("choose")}</span><canvas hidden></canvas></div>
        <small>${text("help")}</small>
        <div class="zoom">
          <input type="range" min="100" max="600" value="100" name="zoom" aria-label="${text("zoom")}">
          <output>100%</output>
          <button type="button" name="resetView">${text("reset")}</button>
        </div>
      </div>
    </fieldset>
    <div role="status">${text("hint")}</div>
    <textarea readonly hidden rows="4" aria-label="${text("paths")}"></textarea>
    <button type="button" name="generate" disabled><i class="fas fa-scissors"></i>${text("save")}</button>
  `;
}

function allowed(Picker) {
  return canUpload(Picker) && (game.user.isGM || game.user.can?.("FILES_BROWSE"));
}

function bind(dialog, Picker) {
  const key = `compendium-banner-cutter:v3:${game.world.id}:${game.user.id}`;
  let saved;
  try { saved = JSON.parse(localStorage.getItem(key)); } catch {}
  const settings = preferences(saved, game.world.id);
  const root = dialog.element.querySelector(".wb-banner");
  // DialogV2 can strip the canvas when processing its content string.
  root.innerHTML = content();
  const find = selector => root.querySelector(selector);
  const field = name => find(`[name="${name}"]`);
  const canvas = find("canvas");
  const status = find('[role="status"]');
  const results = find("textarea");
  const generate = field("generate");
  const zoom = field("zoom");
  let picker, image, crop, drag;
  let closed = false;
  let busy = false;
  let request = 0;

  function persist() {
    try { localStorage.setItem(key, JSON.stringify(settings)); } catch {}
  }

  function folder() {
    const { source, bucket, path } = settings.destination;
    field("folder").value = path;
    find(".storage").textContent = [source, bucket].filter(Boolean).join(" / ");
  }

  function draw(center) {
    find("output").textContent = zoom.value + "%";
    if (!image) return;
    if (!center && crop) center = { x: crop.x + crop.width / 2, y: crop.y + crop.height / 2 };
    crop = cropArea(image, settings.count, zoom.value / 100, center);
    preview(canvas, image, crop, settings.count);
    status.textContent = banner("size", {
      source: `${image.naturalWidth}×${image.naturalHeight}`,
      crop: `${Math.round(crop.width)}×${Math.round(crop.height)}`,
      output: `${WIDTH}×${HEIGHT * settings.count}`
    }) + ". " + banner("hint");
  }

  function reset() {
    zoom.value = "100";
    crop = null;
    draw();
  }

  function sync() {
    settings.count = Math.min(50, Math.max(1, Math.round(field("count").value)));
    settings.quality = Math.min(100, Math.max(10, Math.round(field("quality").value)));
    settings.format = field("format").value;
    settings.baseName = field("baseName").value;
    settings.copyPathsToClipboard = field("copy").checked;
    const png = settings.format === "image/png";
    field("quality").disabled = png;
    field("quality").title = png ? t("shot_lossless") : "";
    persist();
  }

  async function load(path) {
    const id = ++request;
    image = drag = null;
    canvas.hidden = generate.disabled = true;
    const placeholder = find(".stage span");
    placeholder.hidden = false;
    placeholder.textContent = banner("loading");
    status.textContent = banner("hint");
    field("image").value = settings.imagePath = path;
    persist();
    try {
      const url = /^(https?:|blob:|data:|\/)/i.test(path) ? path : foundry.utils.getRoute?.(path) ?? path;
      const next = new Image();
      if (new URL(url, location.href).origin !== location.origin) next.crossOrigin = "anonymous";
      next.src = url;
      await next.decode();
      if (closed || id !== request) return;
      image = next;
      placeholder.hidden = true;
      canvas.hidden = generate.disabled = false;
      reset();
    } catch (error) {
      if (closed || id !== request) return;
      console.warn(error);
      placeholder.textContent = banner("choose");
      status.textContent = banner("load");
    }
  }

  async function browse(type) {
    const source = type === "image";
    const previous = source ? settings.sourceLocation : settings.destination;
    try {
      await picker?.close?.();
      if (closed || busy) return;
      picker = new Picker({
        type, current: source ? settings.imagePath : previous.path,
        activeSource: previous.source, bucket: previous.bucket ?? undefined,
        callback(path, active) {
          if (closed || busy) return;
          const location = locationOf(active ?? picker, previous);
          if (source) {
            settings.sourceLocation = location;
            field("baseName").value = settings.baseName = imageName(path);
            return load(path);
          }
          settings.destination = { ...location, path: cleanPath(path) };
          folder();
          persist();
        }
      });
      await picker.render({ force: true });
    } catch (error) {
      console.warn(error);
      ui.notifications.error(banner("unavailable"));
    }
  }

  for (const name of ["count", "baseName", "quality", "format"]) field(name).value = settings[name];
  field("copy").checked = settings.copyPathsToClipboard;
  folder();
  sync();
  field("pick-image").onclick = () => browse("image");
  field("pick-folder").onclick = () => browse("folder");
  field("count").oninput = () => {
    if (!field("count").value) return;
    sync();
    draw();
  };
  find(".settings").onchange = () => {
    sync();
    field("count").value = settings.count;
    field("quality").value = settings.quality;
    draw();
  };
  zoom.oninput = () => draw();
  field("resetView").onclick = reset;
  canvas.onwheel = event => {
    if (!image || busy) return;
    event.preventDefault();
    zoom.value = Math.round(zoom.value * Math.exp(-event.deltaY * 0.001));
    draw();
  };
  canvas.onpointerdown = event => {
    if (busy || !image || event.button !== 0) return;
    canvas.setPointerCapture(event.pointerId);
    drag = event;
    event.preventDefault();
  };
  canvas.onpointermove = event => {
    if (busy || drag?.pointerId !== event.pointerId) return;
    const rect = canvas.getBoundingClientRect();
    draw({
      x: crop.x + crop.width * (0.5 - (event.clientX - drag.clientX) / rect.width),
      y: crop.y + crop.height * (0.5 - (event.clientY - drag.clientY) / rect.height)
    });
    drag = event;
  };
  canvas.onlostpointercapture = () => { drag = null; };

  async function finish(count) {
    console.info(results.value);
    const done = banner("done", { n: count });
    if (settings.copyPathsToClipboard) {
      try {
        await navigator.clipboard.writeText(results.value);
      } catch {
        if (closed) return;
        results.hidden = false;
        status.textContent = done + " " + banner("manual");
        results.select();
        return;
      }
    }
    if (closed) return;
    ui.notifications.info(done + (settings.copyPathsToClipboard ? " " + banner("copied") : ""));
    await dialog.close();
  }

  generate.onclick = async () => {
    if (busy || !image || closed) return;
    if (!allowed(Picker)) return ui.notifications.warn(banner("permissions"));
    sync();
    draw();
    busy = generate.disabled = find("fieldset").disabled = true;
    results.hidden = true;
    const paths = [];
    const { source, path, bucket } = settings.destination;
    const total = settings.count;
    try {
      for await (const file of slices(image, crop, settings)) {
        if (closed) return;
        status.textContent = banner("progress", { n: paths.length + 1, total, name: file.name });
        const result = await Picker.upload(source, path, file, bucket ? { bucket } : {}, { notify: false });
        if (closed) return;
        if (!result || result.error) throw new Error(result?.error || banner("upload"));
        paths.push(result.path || result.url || [path, file.name].filter(Boolean).join("/"));
        results.value = bannerLines(paths);
      }
      await finish(paths.length);
    } catch (error) {
      if (closed) return;
      results.hidden = !paths.length;
      const message = error?.name === "SecurityError" ? banner("load") : error?.message ?? String(error);
      status.textContent = banner("failed", { n: paths.length, total, message });
      ui.notifications.error(escape(status.textContent));
      return;
    } finally {
      busy = generate.disabled = find("fieldset").disabled = false;
    }
  };

  dialog.addEventListener("close", () => {
    closed = true;
    picker?.close?.();
    image = drag = null;
  }, { once: true });
  if (settings.imagePath) void load(settings.imagePath);
}

export async function compendiumBannerCutter() {
  const { foundry, game, ui } = globalThis;
  const Dialog = foundry?.applications?.api?.DialogV2;
  const Picker = foundry?.applications?.apps?.FilePicker ?? globalThis.FilePicker;
  if (!game?.world || !game.user || !Dialog || !Picker) {
    ui?.notifications?.warn(banner("unavailable"));
    return null;
  }
  if (!allowed(Picker)) {
    ui?.notifications?.warn(banner("permissions"));
    return null;
  }
  const dialog = new Dialog({
    window: { title: banner("title"), icon: "fas fa-images", resizable: true },
    position: { width: Math.min(860, window.innerWidth - 24), height: "auto" },
    content: '<div class="wb-banner"></div>',
    buttons: [{ action: "cancel", label: t("cancel"), icon: "fas fa-times" }]
  });
  dialog.addEventListener("render", () => bind(dialog, Picker), { once: true });
  await dialog.render({ force: true });
  return dialog;
}
