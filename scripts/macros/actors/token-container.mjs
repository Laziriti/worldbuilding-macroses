import { t } from "../../shared/core/i18n.mjs";
import { msg, LABEL, FLAG, tileCode, recognized, upgrade, operate } from "../../shared/token-container/token-container.mjs";
import { createContainer } from "../../shared/token-container/token-container-create.mjs";

const escape = value => foundry.utils.escapeHTML(String(value));
const html = (key, data) => escape(msg(key, data));
const operations = ["update", "deploy", "pack", "prepare", "finish"];
const icons = ["chest", "mystery-man", "combat", "skull", "pawprint", "door-closed", "trap", "target"];

function options(count) {
  const select = (name, keys) => `<label>${html(name)}<select name="${name}">
    ${keys.map(key => `<option value="${key}">${html(key)}</option>`).join("")}</select></label>`;
  const check = (name, enabled = false) => `<label style="display:flex;align-items:center;gap:6px">
    <input type="checkbox" name="${name}" ${enabled ? "checked" : ""}>${html(name)}</label>`;
  return `<fieldset><legend>${html("new", { count })}</legend>
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px 18px">
      <label>${html("name")}<input name="containerName" type="text" value="${html("group")}"></label>
      ${select("icon", icons)}
      <label>${html("size")}<select name="tileSize">${[1,2,3,4,5].map(i =>
        `<option value="${i}" ${i === 2 ? "selected" : ""}>${i} × ${i}</option>`).join("")}</select></label>
      <label>${html("alpha")}<input type="range" name="alpha" min="0" max="1" step="0.05" value="0.5"></label>
      ${select("storage", ["tile", "journal"])}
      ${select("placement", ["absolute", "relative"])}
      ${check("captureOnPack")}${check("selectTokens", true)}
      ${check("cleanupCombatants", true)}${check("hidden", true)}${check("locked")}
    </div><p class="hint">${html("hint")}</p></fieldset>
    <fieldset><legend>${html("bulk")}</legend>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:18px">
        ${select("scope", ["scene", "world"])}${select("operation", operations)}
      </div></fieldset>`;
}

function read(f) {
  const alpha = Number(f.alpha.value);
  return {
    name: f.containerName.value.trim() || msg("group"), icon: `icons/svg/${f.icon.value}.svg`,
    size: Number(f.tileSize.value), alpha: Number.isFinite(alpha) ? Math.min(1, Math.max(0, alpha)) : 0.5,
    storage: f.storage.value, hidden: f.hidden.checked, locked: f.locked.checked,
    options: { placement: f.placement.value, captureOnPack: f.captureOnPack.checked,
      selectTokens: f.selectTokens.checked, cleanupCombatants: f.cleanupCombatants.checked }
  };
}

async function bulk(Dialog, scene, { operation, scope }) {
  const scenes = scope === "world" ? game.scenes.contents : scene ? [scene] : [];
  if (!scenes.length) throw Error(msg("sceneError"));
  const tiles = scenes.flatMap(s => s.tiles.contents.filter(recognized));
  if (!tiles.length) {
    ui.notifications.warn(msg("empty"));
    return [];
  }
  if (!await Dialog.confirm({
    window: { title: msg(operation) },
    content: `<p>${html("found", { scope: scope === "world" ? msg("world") : scene.name, count: tiles.length })}</p>
      <p>${html(operation + "Hint")}</p><p>${html("single")}</p>`,
    yes: { default: false }, no: { default: true }, rejectClose: false, modal: true
  })) return null;
  const report = [], code = tileCode();
  for (const tile of tiles) {
    const row = { scene: tile.parent.name, container: tile.getFlag("world", FLAG)?.name || tile.id,
      uuid: tile.uuid, operation };
    try {
      if (!game.user.isGM) throw Error(msg("run_gm"));
      row.updated = await upgrade(tile, code);
      if (operation === "update") row.status = row.updated ? "updated" : "current";
      else Object.assign(row, await operate(tile, operation));
    } catch (error) {
      row.status = "error";
      row.error = error.message ?? String(error);
      console.error(tile.uuid, error);
    }
    report.push(row);
    if (report.length % 20 === 0) await new Promise(resolve => setTimeout(resolve, 0));
  }
  globalThis.__TC_LAST_REPORT__ = report;
  console.table(report);
  const errors = report.filter(r => r.status === "error");
  const sum = key => report.reduce((total, r) => total + Number(r[key] || 0), 0);
  await Dialog.wait({
    window: { title: msg(operation) }, position: { width: 620 },
    content: `<p>${html("report", { count: report.length, updated: sum("updated"), created: sum("created"),
      deleted: sum("deleted"), errors: errors.length })}</p>` + (errors.length ?
      `<p>${html("partial")}</p>${operation === "prepare" ? `<strong>${html("incomplete")}</strong>` : ""}
       <ul>${errors.map(r => `<li>${escape(r.scene)} / ${escape(r.container)} — ${escape(r.error)}</li>`).join("")}</ul>` : ""),
    buttons: [{ action: "close", label: msg("close"), default: true }], rejectClose: false, modal: true
  });
  return report;
}

export async function tokenContainer() {
  const { game, canvas, foundry, ui } = globalThis;
  const Dialog = foundry?.applications?.api?.DialogV2;
  if (!game?.user?.isGM || !Dialog?.wait || !game.scenes?.contents || globalThis.__TC_MANAGER_BUSY__) {
    ui?.notifications?.warn(msg(!game?.user?.isGM ? "run_gm" : globalThis.__TC_MANAGER_BUSY__ ? "run_busy" : "sceneError"));
    return null;
  }
  globalThis.__TC_MANAGER_BUSY__ = true;
  try {
    const scene = canvas?.scene;
    const objects = canvas?.ready ? [...canvas.tokens.controlled] : [];
    const result = await Dialog.wait({
      window: { title: `${msg("title")} · ${LABEL}`, icon: "fa-solid fa-box" },
      position: { width: 680 }, content: options(objects.length), modal: true, rejectClose: false,
      buttons: [
        { action: "create", label: msg("create"), icon: "fa-solid fa-box",
          callback: (_, b) => ({ operation: "create", settings: read(b.form.elements) }) },
        { action: "bulk", label: msg("bulk"), icon: "fa-solid fa-layer-group",
          callback: (_, b) => ({ operation: b.form.elements.operation.value, scope: b.form.elements.scope.value }) },
        { action: "cancel", label: t("cancel"), default: true }
      ]
    });
    if (!result || typeof result !== "object") return null;
    if (!game.user.isGM) throw Error(msg("run_gm"));
    if (result.operation === "create") return await createContainer(scene, objects, result.settings);
    if (operations.includes(result.operation)) return await bulk(Dialog, scene, result);
    return null;
  } catch (error) {
    console.error("Token Container", error);
    ui.notifications.error(escape(error.message ?? error));
    return null;
  } finally {
    globalThis.__TC_MANAGER_BUSY__ = false;
  }
}
