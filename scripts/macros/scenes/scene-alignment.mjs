import { t } from "../../shared/core/i18n.mjs";
import { alignedShift, alignmentPatch, fitGrid, sceneGeometry } from "../../shared/scene-alignment.mjs";

const msg = (key, data) => t("align_" + key, data);
const esc = value => foundry.utils.escapeHTML(String(value));
const label = key => esc(msg(key));
let active;

function layout(scene) {
  const number = (key, value, min, max) => `<label>${label(key)}
    <input type="number" step="1" name="${key}" value="${value}" min="${min}" max="${max}" required></label>`;
  const max = Math.max(scene.width, scene.height);
  return `<div class="wb-align">
    <strong>${esc(scene.name)}</strong>
    <p>${label("hint")}</p>
    <div class="align-line">${number("columns", 3, 0, scene.width)}${number("rows", 3, 0, scene.height)}</div>
    <div class="align-line">
      <button type="button" data-point="a"></button><button type="button" data-point="b"></button>
    </div>
    <div data-result></div>
    <div class="align-line">
      ${number("size", scene.grid.size, CONST.GRID_MIN_SIZE, max)}
      ${number("x", 0, -max, max)}${number("y", 0, -max, max)}
    </div>
    <div class="align-line">
      <button type="button" data-reset>${label("reset")}</button>
      <label><input type="checkbox" name="preview" checked> ${label("preview")}</label>
    </div>
    <small>${label("scope")}</small>
  </div>`;
}

function bind(dialog, scene, board) {
  const root = dialog.element.querySelector(".wb-align");
  const field = name => root.querySelector(`[name="${name}"]`);
  const result = root.querySelector("[data-result]");
  const apply = dialog.element.querySelector('[data-action="apply"]');
  const geometry = sceneGeometry(scene);
  const { sceneX, sceneY } = scene.dimensions;
  const mesh = canvas.interface?.grid?.mesh, original = mesh?.visible;
  const points = {};
  const overlay = document.createElement("div");
  overlay.className = "wb-align-layer";
  overlay.innerHTML = '<div></div><b>A</b><b>B</b>';
  const [lines, a, b] = overlay.children;
  const controller = new AbortController();
  const oldCursor = board.style.cursor;
  let picking = "a", patch, settings, frame, lastView, saving = false;
  const valid = () => canvas.ready && canvas.scene === scene && sceneGeometry(scene) === geometry;
  const value = name => field(name).valueAsNumber;
  const counts = () => ({ columns: value("columns"), rows: value("rows") });
  const fit = () => fitGrid({ ...points, ...counts(), minSize: CONST.GRID_MIN_SIZE });

  function draw() {
    const start = canvas.clientCoordinatesFromCanvas({ x: sceneX, y: sceneY });
    const end = canvas.clientCoordinatesFromCanvas({ x: sceneX + scene.width, y: sceneY + scene.height });
    const scale = (end.x - start.x) / scene.width;
    const view = [start.x, start.y, scale].join("/");
    if (view === lastView) return;
    lastView = view;
    for (const [key, marker] of [["a", a], ["b", b]]) {
      const point = points[key];
      marker.hidden = !point;
      if (!point) continue;
      marker.style.left = start.x + point.x * scale + "px";
      marker.style.top = start.y + point.y * scale + "px";
    }
    lines.hidden = !patch || !field("preview").checked;
    if (lines.hidden) return;
    const { size, shiftX, shiftY } = settings;
    Object.assign(lines.style, {
      left: start.x + "px", top: start.y + "px", width: scene.width * scale + "px",
      height: scene.height * scale + "px", backgroundSize: (size * scale) + "px " + (size * scale) + "px",
      backgroundPosition: (shiftX * scale - .5) + "px " + (shiftY * scale - .5) + "px"
    });
  }

  function refresh(recalculate = false) {
    const fitted = fit();
    if (recalculate) {
      field("size").value = fitted?.size ?? scene.grid.size;
      field("x").value = field("y").value = 0;
    }
    const size = value("size");
    patch = null;
    const fields = ["columns", "rows", "size", "x", "y"];
    if (fitted && !picking && fields.every(key => field(key).validity.valid)) {
      settings = { size, shiftX: alignedShift(points.a.x, size, scene.shiftX) + value("x"),
        shiftY: alignedShift(points.a.y, size, scene.shiftY) + value("y") };
      patch = alignmentPatch(scene, settings, CONST);
    }
    for (const button of root.querySelectorAll("[data-point]")) {
      const key = button.dataset.point, point = points[key];
      button.textContent = key.toUpperCase() + " · " + (point ? point.x + ", " + point.y : msg("pick"));
      button.setAttribute("aria-pressed", String(key === picking));
    }
    if (picking) result.textContent = msg("step", { point: picking.toUpperCase() });
    else if (!patch) {
      result.textContent = msg("invalid", { min: CONST.GRID_MIN_SIZE });
    } else {
      const dx = points.b.x - points.a.x, dy = points.b.y - points.a.y;
      const errorX = dx - (Math.sign(dx) || 1) * value("columns") * size - value("x");
      const errorY = dy - (Math.sign(dy) || 1) * value("rows") * size - value("y");
      result.textContent = msg("result", { exact: fitted.exact.toFixed(2), errorX, errorY,
        x: settings.shiftX, y: settings.shiftY });
    }
    board.style.cursor = picking ? "crosshair" : oldCursor;
    if (apply) apply.disabled = !patch || !Object.keys(patch).length;
    lastView = null;
    draw();
  }

  function capture(event) {
    if (event.target !== board || event.button !== 0) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.type !== "pointerdown" || !picking || saving || !valid()) return;
    const pos = canvas.canvasCoordinatesFromClient({ x: event.clientX, y: event.clientY });
    const x = Math.round(pos.x - sceneX), y = Math.round(pos.y - sceneY);
    if (x < 0 || y < 0 || x > scene.width || y > scene.height) return;
    points[picking] = { x, y };
    picking = !points.a ? "a" : !points.b ? "b" : null;
    refresh(true);
  }

  function animate() {
    if (!valid()) {
      if (!saving) dialog.close();
      return;
    }
    draw();
    frame = requestAnimationFrame(animate);
  }

  function cleanup() {
    if (controller.signal.aborted) return;
    controller.abort();
    Hooks.off("canvasTearDown", teardown);
    cancelAnimationFrame(frame);
    overlay.remove();
    board.style.cursor = oldCursor;
    if (mesh && !mesh.destroyed) mesh.visible = original;
  }

  async function save() {
    if (saving || !patch || !Object.keys(patch).length) return;
    saving = root.inert = true;
    try {
      const ok = await foundry.applications.api.DialogV2.confirm({
        window: { title: msg("title") },
        content: `<p>${esc(msg("confirm", { name: scene.name, size: settings.size, x: settings.shiftX, y: settings.shiftY }))}</p>
          <p>${label("scope")}</p>`,
        yes: { default: false }, no: { default: true }, rejectClose: false
      });
      if (!ok || controller.signal.aborted) return;
      if (!valid() || !game.user.isGM || !scene.canUserModify(game.user, "update")) {
        ui.notifications.warn(label("changed"));
        return;
      }
      const updated = await scene.update(patch, { autoReposition: true });
      if (!updated || scene.grid.size !== settings.size || scene.grid.type !== CONST.GRID_TYPES.SQUARE
        || scene.shiftX !== settings.shiftX || scene.shiftY !== settings.shiftY) throw Error(msg("failed"));
      await dialog.close();
      ui.notifications.info(label("done"));
    } catch (error) {
      console.error(error);
      ui.notifications.error(label("failed"));
    } finally {
      saving = root.inert = false;
      if ((!valid() || controller.signal.aborted) && active === dialog) await dialog.close();
    }
  }

  const teardown = Hooks.on("canvasTearDown", () => {
    cleanup();
    if (!saving) dialog.close();
  });
  dialog.addEventListener("close", cleanup, { once: true });
  for (const button of root.querySelectorAll("[data-point]")) {
    button.onclick = () => { picking = button.dataset.point; refresh(); };
  }
  for (const key of ["columns", "rows", "size", "x", "y", "preview"]) {
    field(key).oninput = () => refresh(key === "columns" || key === "rows");
  }
  root.querySelector("[data-reset]").onclick = () => {
    delete points.a;
    delete points.b;
    picking = "a";
    refresh(true);
  };
  try {
    board.after(overlay);
    if (mesh) mesh.visible = false;
    for (const type of ["pointerdown", "mousedown", "click", "dblclick"]) {
      window.addEventListener(type, capture, { capture: true, signal: controller.signal });
    }
    refresh();
    animate();
  } catch (error) {
    cleanup();
    throw error;
  }
  return save;
}

export async function sceneAlignment() {
  const scene = globalThis.canvas?.scene;
  const board = globalThis.canvas?.app?.canvas ?? globalThis.canvas?.app?.view;
  if (!globalThis.game?.user?.isGM || !scene || !canvas.ready || !board || !scene.canUserModify(game.user, "update")) {
    ui.notifications.warn(label("denied"));
    return null;
  }
  if (![CONST.GRID_TYPES.SQUARE, CONST.GRID_TYPES.GRIDLESS].includes(scene.grid.type)) {
    ui.notifications.warn(label("hex"));
    return null;
  }
  if (active) {
    active.bringToFront();
    return active;
  }
  let save;
  const dialog = new foundry.applications.api.DialogV2({
    window: { title: msg("title"), icon: "fas fa-border-all" },
    position: { width: Math.min(390, innerWidth - 24), left: Math.min(100, Math.max(12, innerWidth - 410)), top: 60 },
    modal: false, form: { closeOnSubmit: false }, content: layout(scene),
    buttons: [
      { action: "apply", label: label("apply"), callback: () => save() },
      { action: "cancel", label: esc(t("cancel")), callback: () => dialog.close() }
    ]
  });
  active = dialog;
  dialog.addEventListener("render", () => { save = bind(dialog, scene, board); }, { once: true });
  dialog.addEventListener("close", () => { active = null; }, { once: true });
  try {
    await dialog.render({ force: true });
    return dialog;
  } catch (error) {
    active = null;
    throw error;
  }
}
