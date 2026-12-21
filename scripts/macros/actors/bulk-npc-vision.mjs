import { t } from "../../shared/core/i18n.mjs";

const isNpc = actor => actor?.hasPlayerOwner === false;
const tokens = scene => scene.tokens.contents.filter(token => isNpc(token.actor));
const hasSight = doc => Boolean(doc.sight?.enabled);
const prototypeSight = actor => hasSight(actor.prototypeToken);

function counts(docs, enabled) {
  const on = docs.filter(enabled).length;
  return [docs.length, on, docs.length - on];
}

function content(scene, scenes, actors) {
  const html = (key, data) => foundry.utils.escapeHTML(t("vision_" + key, data));
  const totals = [0, 0, 0];
  let current = [0, 0, 0];
  for (const worldScene of scenes) {
    const stats = counts(tokens(worldScene), hasSight);
    if (worldScene === scene) current = stats;
    stats.forEach((value, i) => totals[i] += value);
  }
  function row(scope, label, stats, state = "") {
    return `<tr><td><label><input type="radio" name="scope" value="${scope}" ${state}> ${label}</label></td>
      ${stats.map(value => `<td style="text-align:center">${value}</td>`).join("")}</tr>`;
  }
  return `<p>${html("hint")}</p>
    <table><thead><tr>${["scope", "total", "on", "off"].map(key => `<th>${html(key)}</th>`).join("")}</tr></thead>
    <tbody>
      ${row("scene", scene ? html("scene", { name: scene.name }) : html("noScene"), current, scene ? "checked" : "disabled")}
      ${row("allScenes", html("allScenes"), totals)}
      ${row("actors", html("actors"), counts(actors.filter(isNpc), prototypeSight))}
    </tbody></table>`;
}

function changes(docs, enabled, path, enable) {
  return docs.filter(doc => enabled(doc) !== enable).map(doc => ({ _id: doc.id, [path]: enable }));
}

export async function bulkNpcVision() {
  const { game, canvas, ui, foundry } = globalThis;
  const notify = ui?.notifications;
  if (!game?.user?.isGM) {
    notify?.warn(t("vision_gm"));
    return null;
  }
  const Dialog = foundry?.applications?.api?.DialogV2;
  const scene = canvas?.scene;
  if (!Dialog?.wait || !game.scenes?.contents || !game.actors?.contents) {
    notify?.warn(t("vision_unavailable"));
    return null;
  }

  let changed = 0;
  try {
    const result = await Dialog.wait({
      window: { title: t("vision_title"), icon: "fa-solid fa-eye" },
      position: { width: 540 },
      rejectClose: false,
      content: content(scene, game.scenes.contents, game.actors.contents),
      buttons: [
        ...["enable", "disable"].map(action => ({
          action, label: t("vision_" + action),
          icon: action === "enable" ? "fa-solid fa-eye" : "fa-solid fa-eye-slash",
          callback: (_, button) => ({ scope: button.form.elements.scope.value, enable: action === "enable" })
        })),
        { action: "cancel", label: t("cancel"), icon: "fa-solid fa-times", default: true }
      ]
    });
    if (!result || result === "cancel") return null;
    const { scope, enable } = result;
    if (!scope) {
      notify?.warn(t("vision_choose"));
      return null;
    }
    if (!game.user.isGM || !["scene", "allScenes", "actors"].includes(scope)
        || (scope === "scene" && (!scene || canvas.scene !== scene || !game.scenes.contents.includes(scene)))) {
      notify?.warn(t("vision_unavailable"));
      return null;
    }

    if (scope === "actors") {
      const updates = changes(game.actors.contents.filter(isNpc), prototypeSight, "prototypeToken.sight.enabled", enable);
      if (updates.length) await game.actors.documentClass.updateDocuments(updates);
      changed = updates.length;
    } else {
      for (const target of scope === "scene" ? [scene] : game.scenes.contents) {
        const updates = changes(tokens(target), hasSight, "sight.enabled", enable);
        if (!updates.length) continue;
        await target.updateEmbeddedDocuments("Token", updates);
        changed += updates.length;
      }
    }
    notify?.info(t(enable ? "vision_enabled" : "vision_disabled", { changed }));
    return changed;
  } catch (error) {
    console.error("WorldbuildingMacros.bulkNpcVision", error);
    notify?.error(t("vision_error", { changed }));
    return null;
  }
}
