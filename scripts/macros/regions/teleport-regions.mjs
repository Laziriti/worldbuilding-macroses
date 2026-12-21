import { t } from "../../shared/core/i18n.mjs";

const min = 10;
const text = (key, data) => t("tr_" + key, data);
let running = false;

function ask(lines, actions, title = text("title"), render) {
  return foundry.applications.api.DialogV2.wait({
    window: { title }, modal: !render, render, rejectClose: false,
    content: lines.map(line => "<p data-teleport-line>" + foundry.utils.escapeHTML(line) + "</p>").join(""),
    buttons: actions.map(action => ({
      action, label: action === "cancel" ? t("cancel") : text(action),
      callback: () => action
    }))
  });
}

function activeLevel(scene) {
  const id = canvas.level?.id ?? canvas.level?._id;
  return scene.levels?.contents?.find(level => level.id === id);
}

function location() {
  const scene = canvas.scene;
  const active = scene && activeLevel(scene);
  const level = active
    ? active.name + " (" + active.elevation.bottom + " → " + active.elevation.top + ")"
    : text("all");
  return text("current", { scene: scene?.name ?? "—", level });
}

async function ready(name, other) {
  const lines = [location()];
  if (other) lines.push(text("switch"));
  lines.push(text("level"));
  let status;
  function refresh() {
    if (status) status.textContent = location();
  }
  Hooks.on("canvasReady", refresh);
  try {
    return await ask(lines, ["ready", "cancel"], name, (_event, dialog) => {
      status = dialog.element.querySelector("[data-teleport-line]");
      refresh();
    });
  } finally {
    Hooks.off("canvasReady", refresh);
  }
}

function draw(stage) {
  const preview = new PIXI.Graphics();
  preview.eventMode = "none";
  stage.addChild(preview);
  let start, pointer;
  let finish;
  const result = new Promise(resolve => { finish = resolve; });

  function down(event) {
    if (event.button !== 0 || start) return;
    event.stopPropagation();
    pointer = event.pointerId;
    start = event.getLocalPosition(stage);
  }

  function rectangle(event) {
    const end = event.getLocalPosition(stage);
    return {
      x: Math.min(start.x, end.x), y: Math.min(start.y, end.y),
      width: Math.abs(end.x - start.x), height: Math.abs(end.y - start.y)
    };
  }

  function move(event) {
    if (!start || event.pointerId !== pointer) return;
    const { x, y, width, height } = rectangle(event);
    preview.clear();
    if (preview.stroke) preview.rect(x, y, width, height).stroke({ width: 2, color: 0xffff00 });
    else preview.lineStyle(2, 0xffff00, 1).drawRect(x, y, width, height);
  }

  function up(event) {
    if (!start || event.pointerId !== pointer || event.button !== 0) return;
    event.stopPropagation();
    finish(rectangle(event));
  }

  function cancel() { finish(null); }
  function key(event) {
    if (event.key !== "Escape") return;
    event.stopImmediatePropagation();
    cancel();
  }

  const handlers = { pointerdowncapture: down, pointermovecapture: move, pointerupcapture: up,
    pointerupoutside: cancel, pointercancel: cancel };
  for (const [type, handler] of Object.entries(handlers)) stage.on(type, handler);
  window.addEventListener("keydown", key, true);
  window.addEventListener("blur", cancel);
  Hooks.on("canvasTearDown", cancel);
  return result.finally(() => {
    Hooks.off("canvasTearDown", cancel);
    window.removeEventListener("keydown", key, true);
    window.removeEventListener("blur", cancel);
    for (const [type, handler] of Object.entries(handlers)) stage.off(type, handler);
    if (!preview.destroyed) {
      stage.removeChild(preview);
      preview.destroy();
    }
  });
}

async function selectRegion(n, firstScene, other = false) {
  const name = text("name", { n });
  while (true) {
    if (await ready(name, other) !== "ready") return null;

    const scene = canvas.scene;
    if (!canvas.ready || !scene?.createEmbeddedDocuments || !canvas.stage) {
      ui.notifications.warn(text("unavailable"));
      return null;
    }
    if (firstScene && (scene.id !== firstScene.id) !== other) {
      ui.notifications.warn(text(other ? "switch" : "same"));
      continue;
    }
    const level = activeLevel(scene);
    const label = level?.name ?? text("all");
    const elevation = level ? { bottom: level.elevation.bottom, top: level.elevation.top, topInclusive: true }
      : { bottom: null, top: null };
    do {
      ui.notifications.info(text("draw", { n, level: label }));
      const rect = await draw(canvas.stage);
      if (!rect || canvas.scene !== scene || activeLevel(scene)?.id !== level?.id) return null;
      if (rect.width >= min && rect.height >= min) {
        return { scene, label: scene.name + " (" + label + ")", data: {
          name, color: n === 1 ? "#ff0000" : "#0000ff", elevation, levels: level ? [level.id] : [],
          shapes: [{ type: "rectangle", ...rect, rotation: 0, hole: false }],
          visibility: 0, locked: false, behaviors: []
        } };
      }
      if (await ask([text("small", { min })], ["retry", "cancel"], name) !== "retry") return null;
    } while (canvas.ready && canvas.scene === scene && activeLevel(scene)?.id === level?.id);
  }
}

async function save(pair, optionalTeleport, returnTeleport) {
  const created = [];
  try {
    for (const { scene, data } of pair) {
      const [region] = await scene.createEmbeddedDocuments("Region", [data]);
      if (!region) throw new Error("Missing Region");
      created.push(region);
      if (!region.uuid) throw new Error("Missing Region UUID");
    }
    const [region1, region2] = created;
    for (const source of returnTeleport ? created : [region1]) {
      const target = source === region1 ? region2 : region1;
      const [behavior] = await source.createEmbeddedDocuments("RegionBehavior", [{
        type: "teleportToken", disabled: false,
        system: { destinations: [target.uuid], choice: optionalTeleport }
      }]);
      if (!behavior) throw new Error("Missing RegionBehavior");
    }
    return { region1, region2, optionalTeleport, returnTeleport };
  } catch (error) {
    for (const region of created.reverse()) {
      try { await region.delete(); }
      catch (cleanupError) { console.error(cleanupError); }
    }
    throw error;
  }
}

export async function createTeleportRegions() {
  const problem = !globalThis.game?.user?.isGM ? "gm" : running ? "busy"
    : !globalThis.canvas?.ready || !canvas.scene || !canvas.stage ||
      !globalThis.foundry?.applications?.api?.DialogV2?.wait ? "unavailable" : null;
  if (problem) {
    globalThis.ui?.notifications?.warn(text(problem));
    return null;
  }
  running = true;
  try {
    const first = await selectRegion(1);
    if (!first) return null;
    const where = await ask([text("where")], ["same", "other"]);
    if (!where) return null;
    const second = await selectRegion(2, first.scene, where === "other");
    if (!second) return null;
    const mode = await ask([text("mode")], ["optional", "auto"]);
    if (!mode) return null;
    const direction = await ask([text("direction")], ["both", "one"]);
    if (!direction) return null;
    const result = await save([first, second], mode === "optional", direction === "both");
    ui.notifications.info(text("done", {
      from: first.label, arrow: result.returnTeleport ? "↔" : "→", to: second.label
    }));
    return result;
  } catch (error) {
    console.error("createTeleportRegions", error);
    ui.notifications.error(text("failed"));
    return null;
  } finally {
    running = false;
  }
}
