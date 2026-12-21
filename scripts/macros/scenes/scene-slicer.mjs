import { t } from "../../shared/core/i18n.mjs";
import { checkLevels, cuts, directory, sliceScene } from "../../shared/scene-slicer.mjs";

const storageKey = "scene-slicer-macro.preferences.v2";
const esc = value => foundry.utils.escapeHTML(String(value ?? ""));
const label = (key, data) => esc(t("slice_" + key, data));
let active = false;

function form(levels, current) {
  let prefs;
  try { prefs = JSON.parse(localStorage.getItem(storageKey)); } catch {}
  const available = levels.filter(l => l.src);
  const selected = available.filter(l => Array.isArray(prefs?.levelIds) && prefs.levelIds.includes(l.id));
  if (!selected.length) selected.push(available.find(l => l.id === current) ?? available[0]);
  const button = key => `<button type="button" data-op="${key}">${label(key)}</button>`;
  const count = key => `<label>${label(key)}
    <input type="number" min="1" max="20" required name="${key}" value="${esc(prefs?.[key] ?? 2)}"></label>`;
  const mode = key => `<label><input type="radio" name="mode" value="${key}"
    ${(prefs?.mode === "scenes" ? "scenes" : "tiles") === key ? "checked" : ""}> ${label(key)}</label>`;
  const option = key => `<label><input type="checkbox" name="${key}"
    ${prefs?.[key] === false ? "" : "checked"}> ${label(key)}</label>`;
  return `<div class="wb-slicer">
    <fieldset><legend>${label("levels")}</legend>
      <div class="flexrow">${button("all")}${button("current")}${button("none")}</div>
      <div class="slice-levels">${levels.map(l => `<label>
        <input type="checkbox" name="level" value="${esc(l.id)}" ${selected.includes(l) ? "checked" : ""} ${l.src ? "" : "disabled"}>
        <span><b>${esc(l.name)}</b> ${l.id === current ? label("here") : ""}
        <br><small>${l.src ? esc(l.src) : label("empty")}</small></span></label>`).join("")}</div>
    </fieldset>
    <fieldset><legend>${label("grid")}</legend>
      <div class="flexrow">${count("rows")}${count("cols")}</div><small>${label("hint")}</small>
    </fieldset>
    <fieldset><legend>${label("mode")}</legend>
      ${mode("tiles")}${option("deleteBackground")}${mode("scenes")}${option("copyObjects")}
      <small>${label("warning")}</small>
    </fieldset>
    <fieldset><legend>${label("folder")}</legend>
      <div class="flexrow"><input name="folder" type="text" value="${esc(prefs?.folder)}" placeholder="${label("auto")}">
      ${button("browse")}</div><small>${label("data")}</small>
    </fieldset>
    ${button("next")}
  </div>`;
}

function drawGrid(grid, container, signal) {
  for (const axis of ["xs", "ys"]) {
    const positions = grid[axis];
    const vertical = axis === "xs";
    const other = vertical ? grid.ys : grid.xs;
    const length = other.at(-1) - other[0];
    const min = Math.min(50, Math.floor((positions.at(-1) - positions[0]) / (positions.length - 1)));
    for (let i = 1; i < positions.length - 1; i++) {
      const line = container.addChild(new PIXI.Graphics());
      line.eventMode = "static";
      line.cursor = vertical ? "ew-resize" : "ns-resize";
      const rect = vertical ? [-10, 0, 20, length] : [0, -10, length, 20];
      const end = vertical ? [0, length] : [length, 0];
      if (line.stroke) {
        line.rect(...rect).fill({ color: 0xff4444, alpha: 0.22 });
        line.moveTo(0, 0).lineTo(...end).stroke({ color: 0xff4444, width: 3 });
      } else {
        line.beginFill(0xff4444, 0.22).drawRect(...rect).endFill();
        line.lineStyle(3, 0xff4444).moveTo(0, 0).lineTo(...end);
      }
      const align = () => line.position.set(vertical ? positions[i] : other[0], vertical ? other[0] : positions[i]);
      align();
      line.on("pointerdown", event => {
        event.stopPropagation();
        const drag = new AbortController();
        const stop = () => drag.abort();
        signal.addEventListener("abort", stop, { signal: drag.signal });
        for (const type of ["pointerup", "pointercancel", "blur"]) {
          window.addEventListener(type, stop, { signal: drag.signal });
        }
        window.addEventListener("pointermove", e => {
          const { renderer } = canvas.app;
          const box = (canvas.app.canvas ?? canvas.app.view).getBoundingClientRect();
          const point = container.toLocal({
            x: (e.clientX - box.left) * renderer.screen.width / box.width,
            y: (e.clientY - box.top) * renderer.screen.height / box.height
          });
          positions[i] = Math.max(positions[i - 1] + min,
            Math.min(positions[i + 1] - min, Math.round(vertical ? point.x : point.y)));
          align();
        }, { signal: drag.signal });
      });
    }
  }
}

export async function sceneSlicer() {
  const { game, canvas, ui, foundry, Hooks } = globalThis;
  const source = canvas?.scene;
  const Dialog = foundry?.applications?.api?.DialogV2;
  const FilePicker = foundry?.applications?.apps?.FilePicker ?? globalThis.FilePicker;
  const Picker = FilePicker?.implementation ?? FilePicker;
  function fail(key) {
    ui?.notifications?.error(t("slice_" + key));
    return null;
  }
  if (!game?.user?.isGM) return fail("gm");
  if (!source || !canvas.ready) return fail("scene");
  if (active) return fail("busy");
  if (!Dialog || !Picker?.upload) return fail("unavailable");
  const levels = [...(source.levels?.contents ?? [])].sort((a, b) => a.sort - b.sort)
    .map(l => ({ id: l.id, name: l.name, src: l.background?.src }));
  if (!levels.some(l => l.src)) return fail("noLevels");
  const current = canvas.level?.id;
  const cancel = { action: "cancel", label: t("cancel"), icon: "fas fa-times" };
  const dialog = new Dialog({
    window: { title: t("slice_title", { name: source.name }), icon: "fas fa-cut", resizable: true },
    position: { width: 570 }, content: form(levels, current), buttons: [cancel]
  });
  let preview, overlay, running = false;
  const controller = new AbortController();
  const hook = Hooks?.on("canvasTearDown", () => (preview ?? dialog).close());
  function cleanup() {
    controller.abort();
    if (hook != null) Hooks.off("canvasTearDown", hook);
    if (overlay && !overlay.destroyed) overlay.destroy({ children: true });
    overlay = null;
    if (!running) active = false;
  }

  async function next(root) {
    const field = name => root.querySelector(`[name="${name}"]`);
    const ids = [...root.querySelectorAll('[name="level"]:checked')].map(input => input.value);
    const selected = levels.filter(l => l.src && ids.includes(l.id));
    if (!selected.length) return fail("select");
    const settings = {
      rows: Number(field("rows").value), cols: Number(field("cols").value), levelIds: ids,
      mode: root.querySelector('[name="mode"]:checked').value, folder: field("folder").value.trim(),
      deleteBackground: field("deleteBackground").checked, copyObjects: field("copyObjects").checked
    };
    const d = canvas.dimensions;
    let grid;
    try {
      checkLevels(source, selected);
      for (const l of selected) directory(l.src, settings.folder);
      grid = { xs: cuts(d.sceneX, d.sceneWidth, settings.cols), ys: cuts(d.sceneY, d.sceneHeight, settings.rows) };
    } catch (error) {
      return ui.notifications.error(esc(error.message));
    }
    try { localStorage.setItem(storageKey, JSON.stringify(settings)); } catch {}
    try {
      overlay = canvas.controls.addChild(new PIXI.Container());
      overlay.zIndex = 10000;
      drawGrid(grid, overlay, controller.signal);
      preview = new Dialog({
        window: { title: t("slice_confirm"), icon: "fas fa-cut" }, position: { width: 460 },
        content: `<p><b>${label("levels")}</b> · ${selected.map(l => esc(l.name)).join(", ")}</p>
          <p>${settings.rows} × ${settings.cols} · ${label(settings.mode)}</p>
          <p>${settings.mode === "tiles" && settings.deleteBackground ? label("deleteBackground") :
            settings.mode === "scenes" && settings.copyObjects ? label("copyObjects") : ""}</p>
          <p>${label("drag")}</p>`,
        buttons: [{ action: "slice", label: t("slice_run"), icon: "fas fa-check", callback: async () => {
          if (running || controller.signal.aborted) return;
          running = true;
          cleanup();
          try {
            await sliceScene({ source, selected, grid, settings, Picker });
            ui.notifications.info(t("slice_done"));
          } catch (error) {
            console.error("Scene Slicer", error);
            ui.notifications.error(label("failed", { error: error.message }));
          } finally {
            running = false;
            active = false;
          }
        } }, { ...cancel, default: true }]
      });
      preview.addEventListener("close", () => { if (!controller.signal.aborted) cleanup(); });
      await dialog.close();
      if (!controller.signal.aborted) await preview.render({ force: true });
    } catch (error) {
      cleanup();
      ui.notifications.error(esc(error.message));
    }
  }

  dialog.addEventListener("render", () => {
    const root = dialog.element.querySelector(".wb-slicer");
    const folder = root.querySelector('[name="folder"]');
    const sync = () => {
      const tiles = root.querySelector('[name="mode"]:checked').value === "tiles";
      root.querySelector('[name="deleteBackground"]').disabled = !tiles;
      root.querySelector('[name="copyObjects"]').disabled = tiles;
    };
    sync();
    root.addEventListener("change", sync);
    root.addEventListener("click", e => {
      const op = e.target.closest("[data-op]")?.dataset.op;
      if (op === "next") return next(root);
      if (op === "browse") {
        new Picker({ type: "folder", current: folder.value || "worlds",
          callback: path => { folder.value = path; } }).render(true);
      } else if (op) {
        for (const input of root.querySelectorAll('[name="level"]')) {
          input.checked = !input.disabled && (op === "all" || (op === "current" && input.value === current));
        }
      }
    });
  });
  dialog.addEventListener("close", () => { if (!preview) cleanup(); });
  active = true;
  try {
    await dialog.render({ force: true });
    return dialog;
  } catch (error) {
    cleanup();
    throw error;
  }
}
