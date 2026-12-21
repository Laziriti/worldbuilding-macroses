import { t } from "../../shared/core/i18n.mjs";
import { escape } from "../../shared/capture/video-settings.mjs";
import {
  bic, categories, formats, targets, folder, documents, scan, update, cleanupScripts, decode
} from "../../shared/assets/batch-images.mjs";
import { convertFiles, missingFiles, readBackup } from "../../shared/assets/batch-image-files.mjs";

const key = "batch-image-converter";
const text = name => escape(bic(name));
const cancel = { action: "cancel", label: () => t("cancel"), callback: () => null };

function dialog(title, content, buttons, bind) {
  return new Promise((resolve, reject) => {
    const app = new foundry.applications.api.DialogV2({
      window: { title: bic(title), icon: "fas fa-images", resizable: true },
      position: { width: Math.min(650, window.innerWidth - 24) },
      content: '<div class="wb-bic">' + content + '</div>',
      buttons: buttons.map(({ action, label, callback, ...options }) => ({
        ...options, action, label: label ? label() : bic(action),
        callback: (_, button) => {
          try { resolve(callback ? callback(button.form) : action); }
          catch (error) { reject(error); }
        }
      }))
    });
    app.addEventListener("render", () => {
      try { bind?.(app.element.querySelector(".wb-bic")); } catch (error) { reject(error); }
    }, { once: true });
    app.addEventListener("close", () => resolve(null), { once: true });
    Promise.resolve(app.render({ force: true })).catch(reject);
  });
}

function settings(game) {
  let saved;
  try { saved = game.user.getFlag("world", key); } catch {}
  const s = saved ?? {};
  const fields = [];
  function check(name, label, initial = true) {
    fields.push(name);
    return `<label><input type="checkbox" name="${name}" ${(s[name] ?? initial) ? "checked" : ""}>${label}</label>`;
  }
  const option = (value, label, selected) =>
    `<option value="${escape(value)}" ${value === selected ? "selected" : ""}>${escape(label)}</option>`;
  const packs = Array.from(game.packs.values()).filter(p => [...Object.values(categories), "Adventure"].includes(p.documentName));
  const quality = Number(s.quality ?? 0.75);
  const content = `
    <fieldset><legend>${text("scope")}</legend>
      <select name="scope">${["world", "compendium"].map(k => option(k, bic(k), s.scope)).join("")}</select>
      <select name="compendiumId">${packs.map(p => option(p.collection, p.title + " (" + p.documentName + ")", s.compendiumId)).join("")}</select>
      <div class="choices" data-categories>${Object.keys(categories).map(k => check("cat_" + k, text(k))).join("")}</div>
    </fieldset>
    <fieldset><legend>${text("sources")}</legend>
      <div class="choices">${formats.map(k => check("src_" + k, k === "jpg" ? "JPG / JPEG" : k.toUpperCase(), ["png","jpg","bmp"].includes(k))).join("")}</div>
      <small>${text("loss")}</small>
    </fieldset>
    <fieldset><legend>${text("target")}</legend>
      <div class="line"><select name="targetFormat">${targets.map(k => option(k, k.toUpperCase(), s.targetFormat)).join("")}</select>
        <label>${text("resolution")}<select name="maxResolution">
        ${[1024,2048,4096,8192,16384,0].map(n => option(n, n ? n + " px" : bic("unlimited"), s.maxResolution ?? 8192)).join("")}</select></label></div>
      <label>${text("quality")}<input type="range" name="quality" min="0.1" max="1" step="0.05" value="${quality}"><output>${quality.toFixed(2)}</output></label>
    </fieldset>
    <fieldset><legend>${text("skip")}</legend>
      <div class="choices">${["Icons","Systems","Modules"].map(k => check("skip" + k, k.toLowerCase() + "/", k !== "Modules")).join("")}</div>
      <textarea name="excludePaths" rows="2" placeholder="${text("exclude")}">${escape((s.excludePaths ?? []).join("\n"))}</textarea>
    </fieldset>
    ${check("updateRefs", text("refs"))}
    ${check("generateScripts", text("originals"), false)}
    <small>${text("backupHint")}</small>`;
  function submit(form, action) {
    const f = form.elements;
    const config = {
      scope: f.scope.value, compendiumId: f.compendiumId.value, targetFormat: f.targetFormat.value,
      quality: +f.quality.value, maxResolution: +f.maxResolution.value,
      excludePaths: f.excludePaths.value.split("\n").map(p => p.trim()).filter(Boolean)
    };
    for (const name of fields) config[name] = f[name].checked;
    return { action, config };
  }
  return dialog("title", content, [
    { action: "scan", default: true, callback: form => submit(form, "scan") },
    { action: "convert", callback: form => submit(form, "convert") },
    { action: "restore", callback: () => ({ action: "restore" }) }, cancel
  ], root => {
    const field = name => root.querySelector('[name="' + name + '"]');
    const sync = () => {
      const world = field("scope").value === "world";
      field("compendiumId").hidden = world;
      root.querySelector("[data-categories]").hidden = !world;
      field("quality").disabled = field("targetFormat").value === "png";
      field("generateScripts").disabled = !field("updateRefs").checked;
      root.querySelector("output").textContent = (+field("quality").value).toFixed(2);
    };
    root.addEventListener("input", sync);
    sync();
  });
}

const list = (name, values) => `<details><summary>${text(name)} (${values.length})</summary><ul>${values.map(v => "<li>" + escape(v) + "</li>").join("")}</ul></details>`;
const close = { action: "close", label: () => t("close"), default: true };
const size = n => n < 1024 ? n + " B" : n < 1048576 ? (n / 1024).toFixed(1) + " KB" : (n / 1048576).toFixed(2) + " MB";

async function report(stats, paths) {
  const restoring = stats.action === "restore";
  const delta = stats.before - stats.after;
  const scripts = paths.length && !stats.errors.length && !stats.missing.length ? cleanupScripts(paths) : null;
  const rows = {
    elapsed: stats.seconds, ...(!restoring && {
      converted: stats.converted, before: size(stats.before), after: size(stats.after),
      saved: (delta < 0 ? "−" : "") + size(Math.abs(delta)) + " (" + (100 * delta / (stats.before || 1)).toFixed(1) + "%)"
    }), docs: stats.docs, levels: stats.levels, backup: stats.backup
  };
  await dialog(restoring ? "restored" : "result", `
    <table>${Object.entries(rows).filter(([,v]) => v != null).map(([k,v]) => `<tr><td>${text(k)}</td><td>${escape(v)}</td></tr>`).join("")}</table>
    ${stats.errors.length ? list("errors", stats.errors) : ""}
    ${stats.missing.length ? list("missing", stats.missing) : ""}
    ${scripts ? `<fieldset><legend>${text(restoring ? "copies" : "originals")}</legend>
      <small>${text("cleanup")}</small>
      <div class="line"><select name="platform"><option value="bat">Windows (.bat)</option><option value="sh">macOS / Linux (.sh)</option></select>
      <button type="button" name="copy">${text("copy")}</button></div><textarea readonly rows="7"></textarea></fieldset>` : ""}`,
    [close], root => {
      if (!scripts) return;
      const area = root.querySelector("textarea"), platform = root.querySelector("select");
      area.value = scripts.bat;
      platform.onchange = () => { area.value = scripts[platform.value]; };
      root.querySelector("button").onclick = async () => {
        try {
          await navigator.clipboard.writeText(scripts[platform.value]);
          ui.notifications.info(bic("copied"));
        } catch { area.select(); ui.notifications.warn(bic("manual")); }
      };
    });
  return stats;
}

function progress(label) {
  let note;
  return (i, total) => {
    const message = bic(label) + " " + (i + 1) + "/" + total;
    if (!note) note = ui.notifications.info(message, { progress: true });
    note?.update?.({ message, pct: (i + 1) / total });
  };
}

async function restore(game, Picker, stats) {
  const path = await dialog("restore", `<p>${text("restoreHint")}</p><div class="line">
    <input type="text" name="backupPath" placeholder="${folder}/…json">
    <button type="button">${escape(t("video_browse"))}</button></div>`,
    [{ action: "check", callback: form => form.elements.backupPath.value.trim() }, cancel], root => {
      root.querySelector("button").onclick = () => new Picker({
        type: "any", current: folder + "/", callback: value => { root.querySelector("input").value = value; }
      }).render({ force: true });
    });
  if (!path) return null;
  const data = await readBackup(path, game);
  stats.backup = path;
  stats.missing = await missingFiles(data.originals, progress("check"));
  const target = data.scope === "world" ? game.world.id : data.compendiumId;
  const answer = await dialog("restore", `<p>${escape(target)} · ${text("files")} (${data.originals.length})</p>
    <p>${text("restoreHint")}</p>
    ${stats.missing.length ? "<strong>" + text("broken") + "</strong>" + list("missing", stats.missing) : ""}`,
    [{ action: "restore" }, { ...cancel, default: true }]);
  if (answer !== "restore") return null;
  if (data.updateRefs !== false) await update(await documents(data, game), data.reverse, stats, progress("restore"));
  return data.converted;
}

let running = false;
export async function batchImageConverter() {
  const { game, foundry, ui } = globalThis;
  const Picker = foundry?.applications?.apps?.FilePicker;
  if (running || !game?.user?.isGM || !game.world || !game.packs || !Picker?.upload || !foundry?.applications?.api?.DialogV2) {
    ui?.notifications?.warn(bic(running ? "busy" : "unavailable"));
    return null;
  }
  running = true;
  try {
    const choice = await settings(game);
    if (!choice) return null;
    const { action, config } = choice;
    const start = Date.now();
    const stats = { action, converted: 0, before: 0, after: 0, docs: 0, levels: 0, errors: [], missing: [] };
    let cleanup = [];
    if (action === "restore") {
      cleanup = await restore(game, Picker, stats);
      if (!cleanup) return null;
    } else {
      config.categories = Object.keys(categories).filter(k => config.scope === "compendium" || config["cat_" + k]);
      if (!config.categories.length || !formats.some(k => config["src_" + k])) throw Error(bic("select"));
      try { await game.user.setFlag("world", key, config); } catch { ui.notifications.warn(bic("settings")); }
      ui.notifications.info(bic("scan"));
      const { pack, docs } = await documents(config, game);
      const { files, affected } = scan(docs, config);
      if (action === "scan" || !files.size) {
        const paths = [...files.keys()];
        const names = affected.map(doc => doc.documentName + " · " + (doc.name || doc.id));
        const counts = ["worlds/", "modules/"].map(p => p + " · " + paths.filter(v => v.startsWith(p)).length);
        await dialog("scan", counts.join("　") + list("files", paths) + list("affected", names), [close]);
        return { action, files: paths, documents: names };
      }
      const map = await convertFiles({ files, config, game, Picker, stats, progress: progress("convert") });
      if (config.updateRefs && map.size) {
        await update({ docs: affected, pack }, map, stats, progress("refs"));
        if (config.generateScripts && stats.docs) cleanup = [...new Set([...map.keys()].map(decode))];
      }
    }
    stats.seconds = ((Date.now() - start) / 1000).toFixed(1);
    return await report(stats, cleanup);
  } catch (error) {
    ui.notifications.error(escape(error.message));
    return null;
  } finally { running = false; }
}
