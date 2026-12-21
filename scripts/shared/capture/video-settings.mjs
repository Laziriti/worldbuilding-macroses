import { t } from "../core/i18n.mjs";

export const label = (key, data) => t("video_" + key, data);
export const escape = value => foundry.utils.escapeHTML(String(value));
export const canUpload = picker => Boolean(picker?.upload && (game.user.isGM || game.user.can?.("FILES_UPLOAD")));
export const cleanPath = path => String(path ?? "").replaceAll("\\", "/").replace(/^\/+|\/+$/g, "");
export const prefix = name => String(name ?? "").trim().replace(/[\\/:*?"<>|\s_]+/g, "_").replace(/^\.+|\.+$/g, "") || "recording";

export function choices(recorder) {
  const format = [
    ["video/webm;codecs=vp9,opus", "WebM · VP9 / Opus"],
    ["video/webm;codecs=vp8,opus", "WebM · VP8 / Opus"],
    ["video/webm", label("browser", { type: "WebM" })],
    ["video/mp4;codecs=avc1.42E01E,mp4a.40.2", "MP4 · H.264 / AAC"],
    ["video/mp4", label("browser", { type: "MP4" })]
  ].filter(([mime]) => {
    try { return recorder.isTypeSupported(mime); } catch { return false; }
  });
  format.push(["auto", label("auto")]);
  const list = (...values) => values.map(value => [value, label(value)]);
  return {
    captureMode: list("full", "canvas", "area", "window"),
    aspect: [["16:9","16:9"], ["4:3","4:3"], ["free", label("free")]],
    resolution: [...list("source"), ...["640x360","854x480","960x540","1280x720","1920x1080","2560x1440"]
      .map(size => [size, size.replace("x", "×")])],
    scaling: list("contain", "cover", "stretch"),
    frameRate: [15,24,30,60].map(n => [n, label("fps", { n })]),
    videoBitrate: [1,2,4,6,8,12].map(n => [n * 1e6, label("mbps", { n })]),
    format,
    countdown: [0,3,5,10].map(n => [n, n ? label("seconds", { n }) : label("none")]),
    saveMode: list("upload", "download")
  };
}

const flags = { captureAudio: false, avoidToolbar: true, copyPath: true, postToChat: false };

export function preferences(saved, options, world, upload) {
  const settings = { frameRate: 30, videoBitrate: 4e6, countdown: 3,
    format: options.format.find(([mime]) => mime.startsWith("video/webm"))?.[0] ?? "auto" };
  for (const [key, items] of Object.entries(options)) {
    settings[key] = items.some(([value]) => saved?.[key] === value) ? saved[key] : settings[key] ?? items[0][0];
  }
  for (const [key, value] of Object.entries(flags)) {
    settings[key] = typeof saved?.[key] === "boolean" ? saved[key] : value;
  }
  if (!upload) settings.saveMode = "download";
  const { x, y, width, height } = saved?.area ?? {};
  const destination = saved?.destination;
  return {
    ...settings, filenamePrefix: prefix(saved?.filenamePrefix),
    area: [x,y,width,height].every(Number.isFinite) && x >= 0 && y >= 0 && width > 0 && height > 0 &&
      x + width <= 1.00001 && y + height <= 1.00001 ? { x,y,width,height } : { x: .1, y: .1, width: .8, height: .8 },
    toolbar: { x: Number.isFinite(saved?.toolbar?.x) ? saved.toolbar.x : null,
      y: Number.isFinite(saved?.toolbar?.y) ? saved.toolbar.y : 80 },
    destination: { path: cleanPath(destination?.path) || `worlds/${world}`,
      source: destination?.source || "data", bucket: destination?.bucket ?? null },
    windowTargetId: saved?.windowTargetId ?? null
  };
}

export function optionHTML(items, selected) {
  return items.map(([value, name]) =>
    `<option value="${escape(value)}" ${value === selected ? "selected" : ""}>${escape(name)}</option>`).join("");
}

export function settingsDialog(settings, options, Picker, reset, save, closed) {
  const destination = { ...settings.destination };
  const title = key => escape(label(key));
  const select = key => `<label>${title(key)}<select name="${key}">${optionHTML(options[key], settings[key])}</select></label>`;
  const check = key => `<label><input type="checkbox" name="${key}" ${settings[key] ? "checked" : ""}>${title(key)}</label>`;
  const content = `<div class="wbm-video-form">
    ${select("captureMode")}
    <div>${select("aspect")}${select("resolution")}</div>
    ${select("scaling")}
    <div>${select("frameRate")}${select("videoBitrate")}</div>
    ${select("format")}
    <div>${select("countdown")}${select("saveMode")}</div>
    ${check("captureAudio")}${check("avoidToolbar")}
    <label>${title("prefix")}<input type="text" name="filenamePrefix" value="${escape(settings.filenamePrefix)}"></label>
    <section>
      <label>${title("folder")}</label>
      <div class="wbm-video-folder"><input readonly name="folder" value="${escape(destination.path)}">
        <button type="button" name="browse"><i class="fas fa-folder-open"></i>${title("browse")}</button></div>
      ${check("copyPath")}${check("postToChat")}
    </section>
    <button type="button" name="reset">${title("reset")}</button>
    <small>${title("hint")}</small>
  </div>`;
  let picker;
  const field = key => dialog.element.querySelector(`[name="${key}"]`);
  const dialog = new foundry.applications.api.DialogV2({
    window: { title: title("title"), icon: "fas fa-video", resizable: true },
    position: { width: 540 }, content,
    buttons: [
      { action: "save", label: title("save"), default: true, callback: () => {
        const next = { destination, filenamePrefix: prefix(field("filenamePrefix").value) };
        for (const key of Object.keys(options)) {
          next[key] = typeof settings[key] === "number" ? Number(field(key).value) : field(key).value;
        }
        for (const key of Object.keys(flags)) next[key] = field(key).checked;
        save(next);
      } },
      { action: "cancel", label: escape(t("cancel")) }
    ]
  });
  dialog.addEventListener("render", () => {
    const sync = () => {
      const mode = field("captureMode").value;
      field("captureAudio").disabled = mode === "canvas";
      field("aspect").disabled = mode !== "area";
      field("avoidToolbar").disabled = !["area","window"].includes(mode);
      field("scaling").disabled = field("resolution").value === "source";
      dialog.element.querySelector(".wbm-video-form section").hidden = field("saveMode").value !== "upload";
    };
    field("saveMode").querySelector('[value="upload"]').disabled = !canUpload(Picker);
    field("browse").disabled = !(game.user.isGM || game.user.can?.("FILES_BROWSE"));
    dialog.element.querySelector(".wbm-video-form").onchange = sync;
    sync();
    field("reset").onclick = reset;
    field("browse").onclick = () => {
      picker = new Picker({ type: "folder", current: destination.path, activeSource: destination.source,
        bucket: destination.bucket ?? undefined, callback: (path, active = picker) => {
          destination.path = cleanPath(path) || `worlds/${game.world.id}`;
          destination.source = active?.activeSource ?? active?.options?.activeSource ?? destination.source;
          destination.bucket = active?.bucket ?? active?.options?.bucket ?? null;
          field("folder").value = destination.path;
        } });
      picker.render({ force: true });
    };
  });
  dialog.addEventListener("close", () => { picker?.close?.(); closed(); });
  return dialog;
}
