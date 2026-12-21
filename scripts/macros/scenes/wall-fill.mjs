import { t } from "../../shared/core/i18n.mjs";
import { levelTiles, traceWalls, wallTypes } from "../../shared/walls/wall-fill.mjs";
import { prepareMap } from "../../shared/walls/wall-map.mjs";

let active;
const text = (key, data) => t("wf_" + key, data);
const filename = src => src?.split("/").pop() || text("none");

function form(levels, current) {
  const escape = foundry.utils.escapeHTML;
  const label = key => escape(text(key));
  const select = (name, options, selected) => `<label>${label(name)}
    <select name="${name}">${options.map(([value, title]) =>
      `<option value="${escape(value)}" ${value === selected ? "selected" : ""}>${escape(title)}</option>`).join("")}</select></label>`;
  const range = (name, min, max, value, step = 1) => `<label>${label(name)}
    <input type="range" name="${name}" min="${min}" max="${max}" step="${step}" value="${value}">
    <output>${value}</output></label>`;
  return `<div class="wb-wall-fill">
    <small>${escape(text("active", { name: current?.name ?? text("none") }))}</small>
    ${select("level", levels.map(l => [l.id, l.name + " (" + l.elevation.bottom + " → " + l.elevation.top + ")"]), current?.id ?? current?._id)}
    <small data-info></small>
    <label><input type="checkbox" name="tiles"> ${label("tiles")}</label>
    <small data-tiles></small>
    ${range("tolerance", 5, 120, 35)}
    <small>${label("hint")}</small>
    ${range("radius", 0, 10, 3)}
    ${range("simplify", 0.5, 15, 3, 0.5)}
    ${select("scale", ["2","3","4","6"].map(n => [n, "1:" + n]), "4")}
    ${select("metric", [["hsl","HSL"],["rgb","RGB"]], "hsl")}
    ${select("type", Object.keys(wallTypes).map(key => [key, text(key)]), "terrain")}
    <button type="button" data-prepare><i class="fas fa-wand-magic-sparkles"></i>${label("prepare")}</button>
    <div role="status">${label("start")}</div>
    <div class="actions">
      <button type="button" data-create disabled><i class="fas fa-check"></i>${label("create")}</button>
      <button type="button" data-reset disabled>${label("reset")}</button>
    </div>
  </div>`;
}

function bind(root, scene, stage, dim, signal) {
  const field = name => root.querySelector(`[name="${name}"]`);
  const button = name => root.querySelector(`[data-${name}]`);
  const status = (key, data) => { root.querySelector('[role="status"]').textContent = text(key, data); };
  const level = () => scene.levels.contents.find(l => l.id === field("level").value);
  let image, overlay, busy = false, segments = [];
  const valid = () => !signal.aborted && game.user.isGM && canvas.ready && canvas.scene === scene &&
    canvas.stage === stage && level();

  function controls() {
    for (const input of root.querySelectorAll("input, select, button")) input.disabled = busy;
    button("create").disabled = busy || !segments.length;
    button("reset").disabled = busy || !image;
  }

  function info() {
    const source = level();
    if (!source) return status("unavailable");
    const tiles = levelTiles(scene, source);
    root.querySelector("[data-info]").textContent = text("info", { file: filename(source.background?.src), n: tiles.length });
    const details = root.querySelector("[data-tiles]");
    details.hidden = !field("tiles").checked || !tiles.length;
    details.textContent = tiles.slice(0, 6).map(tile => filename(tile.texture.src)).join(", ") +
      (tiles.length > 6 ? text("more", { n: tiles.length - 6 }) : "");
  }

  function clear() {
    segments = [];
    overlay?.clear();
    controls();
    status(image ? "click" : "start");
  }

  function stop() {
    stage.off("pointerdowncapture", pick);
    if (overlay && !overlay.destroyed) {
      overlay.parent?.removeChild(overlay);
      overlay.destroy();
    }
    overlay = image = null;
    segments = [];
  }
  signal.addEventListener("abort", stop, { once: true });

  function pick(event) {
    if (busy || !image || (event.button ?? 0) !== 0 || !valid()) return;
    const point = event.getLocalPosition?.(stage) ?? event.data?.getLocalPosition?.(stage);
    if (!point) return;
    event.stopPropagation?.();
    clear();
    const result = traceWalls(image, dim, point, {
      tolerance: +field("tolerance").value, metric: field("metric").value, simplifyBy: +field("simplify").value
    });
    if (!result.segments.length) return status(result.count < 20 ? "small" : "empty");
    if (!overlay.stroke) overlay.lineStyle(4, 0x00ff44, 0.9);
    for (const [a,b,c,d] of result.segments) {
      overlay.moveTo(a,b);
      overlay.lineTo(c,d);
    }
    overlay.stroke?.({ width: 4, color: 0x00ff44, alpha: 0.9 });
    segments = result.segments;
    status("selected", { pixels: result.count, loops: result.loops, n: segments.length });
    controls();
  }

  root.oninput = ({ target }) => {
    if (target.type === "range") target.nextElementSibling.textContent = target.value;
    if (target.name === "type") return;
    if (["level","tiles","scale","radius"].includes(target.name)) {
      stop();
      info();
    }
    clear();
  };
  button("reset").onclick = clear;
  button("prepare").onclick = async () => {
    stop();
    busy = true;
    controls();
    status("loading");
    try {
      const source = valid();
      if (!source) return status("unavailable");
      const tiles = field("tiles").checked;
      if (!tiles && !source.background?.src) return status("enableTiles");
      const result = await prepareMap(scene, source, dim, {
        tiles, scale: +field("scale").value, radius: +field("radius").value
      }, signal);
      if (valid() !== source) return status("unavailable");
      if (result.failed) ui.notifications.warn(text("skipped", { n: result.failed }));
      if (!result.image) return status("noMap");
      image = result.image;
      overlay = new PIXI.Graphics();
      overlay.eventMode = "none";
      stage.addChild(overlay);
      stage.on("pointerdowncapture", pick);
      status("ready", { w: image.width, h: image.height });
    } catch (error) {
      if (signal.aborted) return;
      stop();
      console.error("Wall Fill", error);
      status("failed");
    } finally {
      busy = false;
      controls();
    }
  };

  button("create").onclick = async () => {
    const source = valid();
    if (!source) return status("unavailable");
    if (busy || !segments.length) return;
    busy = true;
    const walls = segments.map(c => ({ c, ...wallTypes[field("type").value], dir: 0, door: 0, ds: 0, levels: [source.id] }));
    clear();
    let n = 0;
    try {
      for (let i = 0; i < walls.length; i += 100) {
        if (valid() !== source) break;
        status("saving", { n, total: walls.length });
        const batch = walls.slice(i, i + 100);
        const created = await scene.createEmbeddedDocuments("Wall", batch);
        n += created.length;
        if (created.length !== batch.length) break;
      }
    } catch (error) {
      console.error("Wall Fill", error);
    } finally {
      busy = false;
      controls();
      const ok = n === walls.length;
      const key = ok ? "done" : "partial";
      const data = { n, total: walls.length, name: source.name };
      status(key, data);
      ui.notifications[ok ? "info" : "warn"](foundry.utils.escapeHTML(text(key, data)));
    }
  };
  info();
}

export async function wallFill() {
  const { game, canvas, ui, foundry, Hooks, PIXI } = globalThis;
  const Dialog = foundry?.applications?.api?.DialogV2;
  const scene = canvas?.scene, stage = canvas?.stage, dim = canvas?.dimensions;
  const warning = !game?.user?.isGM ? "gm" : active ? "busy" :
    !canvas?.ready || !scene?.createEmbeddedDocuments || !stage?.on || !stage.off || !stage.addChild ||
    !dim?.sceneWidth || !dim.sceneHeight || !Dialog || !PIXI?.Graphics ? "unavailable" :
    !scene.levels?.contents?.length ? "noLevels" : null;
  if (warning) {
    ui?.notifications?.warn(text(warning));
    return null;
  }
  const levels = [...scene.levels.contents].sort((a,b) => a.elevation.bottom - b.elevation.bottom);
  const controller = new AbortController();
  const dialog = new Dialog({
    window: { title: text("title"), icon: "fas fa-wand-magic-sparkles", resizable: true },
    position: { width: 460, height: "auto" },
    content: form(levels, canvas.level),
    buttons: [{ action: "close", label: t("close"), icon: "fas fa-times" }]
  });
  active = dialog;
  const hook = Hooks?.on("canvasTearDown", () => {
    cleanup();
    void dialog.close();
  });
  function cleanup() {
    if (active !== dialog) return;
    active = null;
    if (hook != null) Hooks.off("canvasTearDown", hook);
    controller.abort();
  }
  dialog.addEventListener("close", cleanup, { once: true });
  dialog.addEventListener("render", () => bind(dialog.element.querySelector(".wb-wall-fill"), scene, stage, dim, controller.signal), { once: true });
  try {
    await dialog.render({ force: true });
    return dialog;
  } catch (error) {
    cleanup();
    throw error;
  }
}
