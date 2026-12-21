import { t } from "../../shared/core/i18n.mjs";

let cancelPending;

export function teleportPlayers() {
  cancelPending?.();
  const { game, canvas, ui, window, Hooks } = globalThis;
  const stage = canvas?.stage;
  const scene = canvas?.scene;
  if (!game?.user?.isGM) {
    ui?.notifications?.warn(t("teleport_gm"));
    return false;
  }
  if (!canvas?.ready || !scene?.moveTokens || !stage?.on || !stage.off || !canvas.tokens?.placeables) {
    ui?.notifications?.warn(t("view_unavailable"));
    return false;
  }

  function cancel() {
    if (cancelPending !== cancel) return;
    cancelPending = null;
    stage.off("pointerdown", onPointer);
    window?.removeEventListener("keydown", onKey, true);
    if (hook != null) Hooks.off("canvasTearDown", hook);
  }

  function onKey(event) {
    if (event.key === "Escape") cancel();
  }

  async function onPointer(event) {
    if (cancelPending !== cancel || (event.button ?? 0) !== 0) return;
    cancel();
    if (!game.user.isGM || !canvas.ready || canvas.scene !== scene || canvas.stage !== stage) return;
    const players = canvas.tokens.placeables.filter(token => token.actor?.hasPlayerOwner);
    if (!players.length) return ui.notifications.warn(t("teleport_empty"));
    try {
      const point = event.getLocalPosition?.(stage) ?? event.data?.getLocalPosition(stage);
      const size = canvas.grid?.size;
      if (!Number.isFinite(point?.x) || !Number.isFinite(point?.y) || !Number.isFinite(size) || size <= 0) {
        return ui.notifications.warn(t("view_unavailable"));
      }
      const cols = Math.ceil(Math.sqrt(players.length));
      const instructions = Object.fromEntries(players.map((token, index) => {
        const x = Math.round(point.x + (index % cols) * size);
        const y = Math.round(point.y + Math.floor(index / cols) * size);
        return [token.id, { waypoints: [{ x, y, action: "displace" }] }];
      }));
      const results = await scene.moveTokens(instructions, {
        animate: false, showRuler: false, autoRotate: false,
        constrainOptions: { ignoreWalls: true, ignoreCost: true }
      });
      const n = players.filter(token => !results[token.id]).length;
      if (n) ui.notifications.warn(t("teleport_stopped", { n }));
    } catch (error) {
      console.error("Teleport players", error);
      ui.notifications.error(t("teleport_error"));
    }
  }

  const hook = Hooks?.on("canvasTearDown", cancel);
  cancelPending = cancel;
  stage.on("pointerdown", onPointer);
  window?.addEventListener("keydown", onKey, true);
  ui.notifications.info(t("teleport_click"));
  return true;
}
