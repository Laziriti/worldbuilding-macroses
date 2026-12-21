import { t } from "./core/i18n.mjs";

function preset(bright, dim, color, alpha, options = {}) {
  const { type = "", speed = 5, intensity = 5, ...settings } = options;
  return {
    bright, dim, color, alpha, angle: 360, rotation: 0, luminosity: 0.5, attenuation: 0.5,
    negative: false, priority: 0, walls: true, hidden: false, darkness: { min: 0, max: 1 },
    animation: { type, speed, intensity, reverse: false }, ...settings
  };
}

export const presets = {
  torch: preset(20, 40, "#ff8800", 0.4, { type: "flame" }),
  candle: preset(5, 10, "#ffaa44", 0.3, { type: "flame", speed: 3, intensity: 3 }),
  lantern: preset(30, 60, "#ffdd88", 0.4),
  bullseye: preset(60, 120, "#ffffff", 0.5, { angle: 60, rotation: 180 }),
  campfire: preset(40, 80, "#ff6600", 0.5, { type: "flame", speed: 4, intensity: 6 }),
  moonlight: preset(0, 120, "#aaddff", 0.2, {
    walls: false, darkness: { min: 0.5, max: 1 }, type: "pulse", speed: 1, intensity: 1
  }),
  sunlight: preset(120, 240, "#ffffaa", 0.3, { walls: false, darkness: { min: 0, max: 0.5 } }),
  magical: preset(25, 50, "#8800ff", 0.4, { type: "pulse", speed: 3, intensity: 4 }),
  darkness: preset(0, 30, "#000000", 0.8, { negative: true, type: "fog", speed: 2, intensity: 3 }),
  lamp: preset(15, 30, "#fff5e0", 0.35, { darkness: { min: 0.3, max: 1 } })
};

export function lightData({ x, y }, settings, levels, tagger) {
  const { rotation, walls, hidden, tags, animation, ...config } = settings;
  config.animation = { ...animation, type: animation.type || null };
  const data = { x: Math.round(x), y: Math.round(y), rotation, walls, hidden, config, levels };
  if (tagger && tags?.length) data.flags = { tagger: { tags: [...tags] } };
  return data;
}

function preview(g, { x, y }, settings, scale) {
  const { bright, dim, rotation, angle } = settings;
  const color = parseInt(settings.color.slice(1), 16);
  const direction = (rotation + 90) * Math.PI / 180;
  const half = angle * Math.PI / 360;
  g.clear();
  function area(radius, alpha) {
    if (!radius) return;
    if (!g.stroke) {
      g.lineStyle(2, color, 0.7);
      g.beginFill(color, alpha);
    }
    if (angle < 360) {
      g.moveTo(x, y);
      g.arc(x, y, radius, direction - half, direction + half);
      g.closePath();
    } else if (g.circle) g.circle(x, y, radius);
    else g.drawCircle(x, y, radius);
    if (g.stroke) {
      g.fill({ color, alpha });
      g.stroke({ width: 2, color, alpha: 0.7 });
    } else g.endFill();
  }
  area(dim * scale, 0.1);
  area(bright * scale, 0.2);
  if (!g.stroke) g.lineStyle(2, 0xffffff);
  g.moveTo(x - 7, y);
  g.lineTo(x + 7, y);
  g.moveTo(x, y - 7);
  g.lineTo(x, y + 7);
  if (angle < 360) {
    const length = Math.max(bright, dim) * scale * 0.4;
    g.moveTo(x, y);
    g.lineTo(x + Math.cos(direction) * length, y + Math.sin(direction) * length);
  }
  g.stroke?.({ width: 2, color: 0xffffff });
}

export function startPlacement({ canvas, read, sync, stop, fail }) {
  const { stage, scene } = canvas;
  const controller = new AbortController();
  const options = { capture: true, signal: controller.signal };
  const ids = [];
  const g = new PIXI.Graphics();
  g.eventMode = "none";
  stage.addChild(g);
  const bar = document.createElement("div");
  bar.className = "wb-light-indicator";
  document.body.append(bar);
  const view = canvas.app?.canvas ?? canvas.app?.view;
  const cursor = view?.style.cursor;
  if (view) view.style.cursor = "crosshair";
  let point, queue = Promise.resolve();
  const valid = () => game.user.isGM && canvas.ready && canvas.scene === scene && canvas.stage === stage;

  function refresh() {
    if (controller.signal.aborted) return;
    const cfg = read(false)?.settings;
    if (!cfg) {
      g.clear();
      bar.textContent = t("light_invalid");
      return;
    }
    bar.classList.toggle("negative", cfg.negative);
    bar.textContent = `×${ids.length}   ${cfg.bright}/${cfg.dim} ${scene.grid?.units ?? ""}   ${cfg.angle}° ↻ ${cfg.rotation}°   ${t("light_hint")}`;
    if (point) draw(cfg);
  }

  function draw(cfg) {
    const scale = canvas.dimensions?.distancePixels ?? (canvas.grid?.size || 100) / (scene.grid?.distance || 5);
    preview(g, point, cfg, scale);
  }

  function move(event) {
    point = event.getLocalPosition(stage);
    const cfg = read(false)?.settings;
    if (cfg) draw(cfg);
  }

  // Keep rapid clicks and undo in input order even across slow server responses.
  function enqueue(action) {
    queue = queue.then(async () => {
      if (valid()) await action();
      refresh();
    }).catch(fail);
  }

  function click(event) {
    if (event.button !== 0 && event.button !== 1) return;
    event.stopPropagation();
    if (event.button === 1 || !valid()) return stop();
    const input = read(true);
    if (!input) return;
    point = event.getLocalPosition(stage);
    const data = lightData(point, input.settings, input.levels, game.modules?.get("tagger")?.active);
    enqueue(async () => {
      const [light] = await scene.createEmbeddedDocuments("AmbientLight", [data]);
      if (light?.id) ids.push(light.id);
    });
  }

  function key(event) {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopImmediatePropagation();
      return stop();
    }
    if (!(event.ctrlKey || event.metaKey) || (event.code !== "KeyZ" && event.key !== "z") ||
        event.target.closest?.("input,textarea,[contenteditable=true]")) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    enqueue(async () => {
      while (ids.length) {
        const light = scene.lights.get(ids.at(-1));
        if (light) await light.delete();
        ids.pop();
        if (light) break;
      }
    });
  }

  function wheel(event) {
    if (!(event.shiftKey || event.ctrlKey || event.metaKey)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    const current = read(false)?.settings;
    if (!current) return;
    const cfg = { ...current };
    const delta = Math.sign(event.deltaY);
    if (event.shiftKey) {
      cfg.bright = Math.max(0, cfg.bright - delta);
      cfg.dim = Math.max(cfg.bright, cfg.dim - delta);
    } else cfg.rotation = (cfg.rotation + delta * 15 + 360) % 360;
    sync(cfg);
    refresh();
  }

  stage.on("pointerdowncapture", click);
  stage.on("pointermove", move);
  window.addEventListener("keydown", key, options);
  (view ?? window).addEventListener("wheel", wheel, { ...options, passive: false });
  refresh();
  return {
    refresh,
    dispose(notify) {
      controller.abort();
      stage.off("pointerdowncapture", click);
      stage.off("pointermove", move);
      if (view) view.style.cursor = cursor;
      if (!g.destroyed) {
        g.parent?.removeChild(g);
        g.destroy();
      }
      bar.remove();
      if (notify) queue.then(() => ui.notifications.info(t("light_done", { n: ids.length })));
    }
  };
}
