import { t } from "../../shared/core/i18n.mjs";
import { planSurfaceLevels } from "../../shared/levels/surface-levels.mjs";

const text = (key, data) => t("sl_" + key, data);
const escape = value => foundry.utils.escapeHTML(String(value));
let running = false;

function chooseMode(Dialog) {
  const modes = ["all", "visibility"];
  return Dialog.wait({
    window: { title: text("title"), icon: "fas fa-layer-group" },
    position: { width: 500 }, rejectClose: false,
    content: modes.map(mode => `<p><b>${escape(text(mode))}</b> — ${escape(text(mode + "Hint"))}</p>`).join(""),
    buttons: [
      ...modes.map(mode => ({
        action: mode, label: text(mode), icon: mode === "all" ? "fas fa-globe" : "fas fa-eye",
        callback: () => mode
      })),
      { action: "cancel", label: t("lm_cancel"), icon: "fas fa-times", callback: () => null }
    ]
  });
}

function preview({ levels, rows, updates }, mode) {
  const names = new Map(levels.map(l => [l.id, l.name]));
  const groups = Map.groupBy(rows, row => row.levelId);
  function tags(ids, target = false) {
    const tag = name => `<span class="${target ? "sl-target" : ""}">${escape(name)}</span>`;
    if (!ids) return `<span>${escape(text("skip"))}</span>`;
    if (!ids.length) return `<span>${escape(text("implicit"))}</span>`;
    if (ids.length === levels.length && ids.every(id => names.has(id))) return tag(text("all"));
    return ids.map(id => tag(names.get(id) ?? id)).join("");
  }
  function renderRow({ name, current, next, changed }) {
    return `<div class="sl-row ${changed ? "changed" : ""}">
      <b>${escape(name)}</b> <small>${escape(text(changed ? "changed" : "same"))}</small>
      <div>${tags(current)} → ${tags(next, true)}</div></div>`;
  }
  const ordered = levels.toSorted((a, b) => a.bottom - b.bottom);
  const blocks = [...ordered, null].map(level => {
    const items = groups.get(level?.id);
    if (!items) return "";
    const title = level ? `${level.name} (${level.bottom} – ${level.top})` : text("unknown");
    return `<section><strong>${escape(title)}</strong>${items.map(renderRow).join("")}</section>`;
  });
  const summary = text("summary", { levels: levels.length, regions: rows.length, count: updates.length });
  return `<div class="wbm-surface-levels"><b>${escape(text(mode))}</b> · ${escape(summary)}${blocks.join("")}</div>`;
}

export async function syncSurfaceLevels() {
  const { game, canvas, ui, foundry } = globalThis;
  const scene = canvas?.scene;
  const Dialog = foundry?.applications?.api?.DialogV2;
  const warning = !game?.user?.isGM ? text("gm") : running ? text("busy") :
    !scene?.levels?.contents?.length || !scene.regions || !scene.updateEmbeddedDocuments || !Dialog ? t("ls_scene") : null;
  if (warning) {
    ui?.notifications?.warn(warning);
    return null;
  }
  running = true;
  try {
    const mode = await chooseMode(Dialog);
    if (mode !== "visibility" && mode !== "all") return null;
    const plan = planSurfaceLevels(scene, mode);
    if (!plan.rows.length) {
      ui.notifications.warn(text("empty"));
      return null;
    }
    const count = plan.updates.length;
    const confirmed = await Dialog.confirm({
      window: { title: text("title"), icon: "fas fa-layer-group" },
      position: { width: 600 }, rejectClose: false, defaultYes: false,
      content: preview(plan, mode),
      yes: { label: count ? text("apply", { count }) : text("nothing"), disabled: !count },
      no: { label: t("lm_cancel") }
    });
    if (!count) return 0;
    if (!confirmed) return null;
    if (canvas.scene !== scene || JSON.stringify(plan) !== JSON.stringify(planSurfaceLevels(scene, mode))) {
      ui.notifications.warn(text("stale"));
      return null;
    }
    for (let i = 0; i < count; i += 50) {
      if (!game.user.isGM || canvas.scene !== scene) throw new Error("Scene or permissions changed");
      const batch = plan.updates.slice(i, i + 50);
      const saved = await scene.updateEmbeddedDocuments("Region", batch);
      if (saved.length !== batch.length) throw new Error("Incomplete region batch");
    }
    ui.notifications.info(text("done", { count, mode: text(mode) }));
    return count;
  } catch (error) {
    console.error("syncSurfaceLevels", error);
    ui.notifications.error(text("failed"));
    return null;
  } finally {
    running = false;
  }
}
