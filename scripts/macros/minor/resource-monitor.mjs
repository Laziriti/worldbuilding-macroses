import { language, t } from "../../shared/core/i18n.mjs";
import { gpuName, renderStats, storageBytes, windowCount } from "../../shared/resource-stats.mjs";

let current;
const label = (key, data) => t("monitor_" + key, data);
const escape = value => foundry.utils.escapeHTML(String(value));
const missing = "—";

function bytes(value) {
  if (value == null) return missing;
  const units = label("units").split(" ");
  let index = 0;
  while (value >= 1024 && index < units.length - 1) {
    value /= 1024;
    index++;
  }
  return Number(value.toFixed(1)) + " " + units[index];
}

function uptime(ms) {
  const seconds = Math.floor(ms / 1000);
  const minutes = Math.floor(seconds / 60);
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  const s = seconds % 60;
  if (h) return label("hours", { h, m });
  return m ? label("minutes", { m, s }) : label("seconds", { s });
}

function snapshot() {
  const { canvas, game, performance, document } = globalThis;
  const { renderer, ticker, screen } = canvas?.app ?? {};
  const stats = renderStats({ stage: canvas?.stage, renderer });
  const { textures } = stats;
  const memory = performance.memory;
  const fps = Math.round(ticker?.FPS);
  const nodes = document.getElementsByTagName("*").length;
  const modules = Array.from(game.modules?.values() ?? []).filter(mod => mod.active).length;
  const connected = game.socket?.connected;
  const pair = (...values) => values.join(" / ");
  const heading = (icon, key) => `<h3><i class="fa-solid fa-${icon}"></i>${escape(label(key))}</h3>`;
  const row = (key, value, tone = "") => `<div class="metric">
    <span>${escape(label(key))}</span><strong class="${tone}">${escape(value)}</strong></div>`;

  let heap = `<small>${escape(label("missing"))}</small>`;
  if (memory?.jsHeapSizeLimit) {
    const percent = Math.min(100, Math.round(100 * memory.usedJSHeapSize / memory.jsHeapSizeLimit));
    const tone = percent < 50 ? "good" : percent < 75 ? "warn" : "bad";
    heap = row("used", bytes(memory.usedJSHeapSize) + " · " + percent + "%", tone)
      + `<div class="bar"><div class="${tone}" style="width:${percent}%"></div></div>`
      + row("limit", pair(bytes(memory.totalJSHeapSize), bytes(memory.jsHeapSizeLimit)));
  }
  const mb = textures?.bytes / 1048576;
  const layers = ["tokens", "lighting", "walls"].map(key => canvas?.[key]?.placeables?.length ?? missing);
  return [
    heading("bolt", "speed"),
    row("fps", Number.isFinite(fps) ? label("frame", { fps, ms: ticker.deltaMS?.toFixed(1) ?? missing }) : missing,
      fps >= 50 ? "good" : fps >= 30 ? "warn" : fps >= 0 ? "bad" : ""),
    row("session", uptime(performance.now())),
    heading("memory", "heap"), heap,
    heading("image", "cache"),
    row("textures", textures?.count ?? missing),
    row("estimate", textures ? "~" + bytes(textures.bytes) : missing,
      !textures ? "" : mb > 800 ? "bad" : mb > 450 ? "warn" : "good"),
    heading("microchip", "webgl"),
    row("buffers", renderer ? pair(stats.buffers, stats.programs) : missing),
    row("gpu", gpuName(renderer) || missing),
    heading("layer-group", "scene"),
    row("viewport", screen ? `${screen.width}×${screen.height} (@${Number((renderer?.resolution ?? 1).toFixed(2))}x)` : missing),
    row("objects", stats.objects.toLocaleString(language()), stats.objects > 4000 ? "warn" : ""),
    row("layers", pair(...layers)),
    heading("globe", "client"),
    row("dom", nodes.toLocaleString(language()), nodes > 6000 ? "warn" : ""),
    row("windows", pair(windowCount(globalThis), modules)),
    row("socket", pair(label(connected ? "online" : "offline"), bytes(storageBytes(globalThis))), connected ? "good" : "bad")
  ].join("");
}

function collectTextures() {
  const gc = globalThis.canvas?.app?.renderer?.textureGC;
  if (!gc?.run) return ui.notifications.warn(label("unsupported"));
  try {
    gc.run();
    ui.notifications.info(label("done"));
  } catch (error) {
    console.warn(error);
    ui.notifications.error(label("error"));
  }
}

function bind(dialog) {
  const root = dialog.element.querySelector(".wb-monitor");
  const metrics = root.querySelector(".metrics");
  const auto = root.querySelector(".auto");
  let timer = null;
  function stop() {
    clearInterval(timer);
    timer = null;
  }
  function refresh() {
    if (!root.isConnected) return stop();
    const top = metrics.scrollTop;
    metrics.innerHTML = snapshot();
    metrics.scrollTop = top;
  }
  root.querySelector(".refresh").onclick = refresh;
  root.querySelector(".gc").onclick = () => {
    collectTextures();
    refresh();
  };
  auto.onclick = () => {
    if (timer !== null) stop();
    else timer = setInterval(refresh, 1000);
    auto.setAttribute("aria-pressed", String(timer !== null));
    auto.textContent = label(timer !== null ? "stop" : "auto");
    refresh();
  };
  refresh();
  return stop;
}

export async function resourceMonitor() {
  const { game, foundry, ui } = globalThis;
  const Dialog = foundry?.applications?.api?.DialogV2;
  if (!game?.world || !game.user || !Dialog) {
    ui?.notifications?.warn(label("unavailable"));
    return null;
  }
  let dialog;
  try {
    if (current) await current.close();
    dialog = new Dialog({
      window: { title: label("title"), icon: "fas fa-microchip", resizable: true },
      position: { width: 410, height: "auto" },
      content: `<div class="wb-monitor">
        <div class="metrics"></div>
        <div class="actions">
          <button type="button" class="refresh">${escape(label("refresh"))}</button>
          <button type="button" class="auto" aria-pressed="false" title="${escape(label("interval"))}">${escape(label("auto"))}</button>
          <button type="button" class="gc" title="${escape(label("hint"))}">${escape(label("gc"))}</button>
        </div></div>`,
      buttons: [{ action: "close", label: t("close"), icon: "fas fa-times" }]
    });
    let stop;
    dialog.addEventListener("render", () => {
      stop?.();
      stop = bind(dialog);
    });
    dialog.addEventListener("close", () => {
      stop?.();
      if (current === dialog) current = null;
    });
    current = dialog;
    await dialog.render({ force: true });
    return dialog;
  } catch (error) {
    if (current === dialog) current = null;
    console.error(error);
    ui?.notifications?.error(label("unavailable"));
    return null;
  }
}
