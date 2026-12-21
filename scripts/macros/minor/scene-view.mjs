import { t } from "../../shared/core/i18n.mjs";

function restoreOnEscape(event) {
  if (event.key !== "Escape") return;
  event.preventDefault();
  event.stopImmediatePropagation();
  document.body.removeAttribute("data-wbm-ui-hidden");
  window.removeEventListener("keydown", restoreOnEscape, true);
}

export function toggleUI() {
  const { game, document, window } = globalThis;
  if (!game?.user || !document?.body || !window) return null;
  const hidden = document.body.toggleAttribute("data-wbm-ui-hidden");
  if (hidden) window.addEventListener("keydown", restoreOnEscape, true);
  else window.removeEventListener("keydown", restoreOnEscape, true);
  return hidden;
}

export function centerScreen() {
  const { game, canvas, ui } = globalThis;
  const { width, height } = canvas?.dimensions ?? {};
  if (!game?.user || !canvas?.scene || canvas.ready === false || typeof canvas.pan !== "function" ||
      ![width, height].every(size => Number.isFinite(size) && size > 0)) {
    ui?.notifications?.warn(t("view_unavailable"));
    return null;
  }
  const view = { x: width / 2, y: height / 2 };
  canvas.pan(view);
  return view;
}

export function fillScene() {
  const { canvas, game, window, ui } = globalThis;
  const { sceneX, sceneY, sceneWidth, sceneHeight } = canvas?.dimensions ?? {};
  const { innerWidth, innerHeight } = window ?? {};
  const sizes = [sceneWidth, sceneHeight, innerWidth, innerHeight];
  if (!game?.user || !canvas?.scene || canvas.ready === false || typeof canvas.pan !== "function" ||
      !Number.isFinite(sceneX) || !Number.isFinite(sceneY) ||
      !sizes.every(size => Number.isFinite(size) && size > 0)) {
    ui?.notifications?.warn(t("view_unavailable"));
    return null;
  }
  const scale = Math.max(innerWidth / sceneWidth, innerHeight / sceneHeight);
  const view = {
    x: sceneX + sceneWidth / 2,
    y: sceneY + sceneHeight / 2,
    scale: Math.min(3, Math.max(0.1, scale))
  };
  canvas.pan(view);
  return view;
}
