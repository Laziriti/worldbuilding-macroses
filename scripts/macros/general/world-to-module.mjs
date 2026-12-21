import { t } from "../../shared/core/i18n.mjs";
import { groupByFolder } from "../../shared/core/folders.mjs";
import { collections, destination, msg, scanAssets } from "../../shared/assets/world-assets.mjs";
import { transfer } from "../../shared/assets/world-transfer.mjs";

let active;
const esc = value => foundry.utils.escapeHTML(String(value ?? ""));
const label = (key, data) => esc(msg(key, data));
const types = Object.keys(collections);
const values = collection => collection?.contents ?? [...(collection?.values() ?? [])];
const collection = type => game[collections[type]];
const current = doc => doc && !doc.pack && types.includes(doc.documentName)
  && collection(doc.documentName)?.get(doc.id) === doc;
const title = phase => msg("title") + " — " + msg(phase);
const wrap = html => `<div class="wb-wtm">${html}</div>`;
const cancel = () => ({ action: "cancel", label: t("cancel"), icon: "fas fa-times" });

function confirm(run, phase, content, yes) {
  return step(run, phase, content, yes);
}

function step(run, phase, content, action, bind) {
  run.phase = phase;
  return new Promise((resolve, reject) => {
    let read = () => true;
    let result = null;
    const dialog = new run.Dialog({
      window: { title: title(phase), icon: "fas fa-box-archive", resizable: true },
      position: { width: Math.min(730, innerWidth - 30), height: "auto" },
      content: wrap(content),
      buttons: [{ action: "next", label: msg(action), default: !!bind, callback: () => {
        try { result = read(); }
        catch (error) { reject(error); }
      } }, { ...cancel(), default: !bind }]
    });
    run.dialog = dialog;
    dialog.addEventListener("close", () => resolve(result), { once: true });
    if (bind) dialog.addEventListener("render", () => {
      try { read = bind(dialog.element); }
      catch (error) { reject(error); dialog.close(); }
    }, { once: true });
    Promise.resolve(dialog.render({ force: true })).catch(reject);
  });
}

async function dropped(data) {
  const docs = [];
  for (const uuid of data.uuids ?? [data.uuid]) {
    let doc;
    try {
      doc = uuid ? await (foundry.utils.fromUuid ?? globalThis.fromUuid)(uuid)
        : (data.type === "Folder" ? game.folders : collection(data.type))?.get(data.id);
    } catch { continue; }
    if (current(doc)) docs.push(doc);
    if (doc?.documentName !== "Folder" || doc.pack || game.folders.get(doc.id) !== doc || !types.includes(doc.type)) continue;
    for (const child of values(collection(doc.type))) {
      for (let folder = child.folder; folder; folder = folder.folder) {
        if (folder.id === doc.id) {
          docs.push(child);
          break;
        }
      }
    }
  }
  return docs;
}

function selectDocuments(run) {
  const selected = new Map();
  return step(run, "selection", `
    <div class="wtm-drop"><i class="fas fa-folder-open"></i> ${label("drop")}</div>
    <strong>${label("quick")}</strong>
    <div class="wtm-row">${types.filter(type => collection(type)?.size).map(type =>
      `<button type="button" data-add="${type}">${label(type)} (${collection(type).size})</button>`).join("")}
      <button type="button" data-clear>${esc(t("clear"))}</button></div>
    <div class="wtm-row"><select name="filter"><option value="">${label("all")}</option>
      ${types.map(type => `<option value="${type}">${label(type)}</option>`).join("")}</select>
      <input type="search" placeholder="${label("search")}"></div>
    <small>${label("filtered")}</small>
    <div class="wtm-list"></div><strong role="status"></strong>`, "next", root => {
    const list = root.querySelector(".wtm-list");
    const filter = root.querySelector("[name=filter]");
    const search = root.querySelector("input[type=search]");
    function render() {
      const query = search.value.trim().toLocaleLowerCase();
      let html = "", shown = 0;
      for (const type of types) {
        if (filter.value && filter.value !== type) continue;
        const docs = [...selected.values()].filter(doc => doc.documentName === type && doc.name.toLocaleLowerCase().includes(query));
        if (!docs.length) continue;
        shown += docs.length;
        html += `<div class="wtm-row"><b>${label(type)} (${docs.length})</b>
          <button type="button" data-reset="${type}">${label("reset")}</button></div>`;
        for (const group of groupByFolder(docs)) {
          html += `<small>${esc(group.path)} (${group.documents.length})</small>`;
          for (const doc of group.documents) {
            const img = doc.img || doc.thumb;
            html += `<div class="wtm-row">${img ? `<img loading="lazy" src="${esc(img)}" alt="">` : ""}
              <span>${esc(doc.name)}</span><button type="button" data-remove="${esc(doc.uuid)}"
              title="${esc(t("sc2t_remove"))}"><i class="fas fa-times"></i></button></div>`;
          }
        }
      }
      list.innerHTML = html || label(selected.size ? "hidden" : "drop");
      root.querySelector(".wb-wtm [role=status]").textContent = msg("selected", { total: selected.size, shown });
      root.querySelector('[data-action="next"]').disabled = !selected.size;
    }
    function add(docs) {
      const before = selected.size;
      for (const doc of docs) if (current(doc)) selected.set(doc.uuid, doc);
      ui.notifications.info(msg("added", { n: selected.size - before }));
      render();
    }
    const zone = root.querySelector(".wb-wtm");
    zone.addEventListener("dragover", event => { event.preventDefault(); zone.classList.add("dragging"); });
    zone.addEventListener("dragleave", () => zone.classList.remove("dragging"));
    zone.addEventListener("drop", async event => {
      event.preventDefault();
      event.stopPropagation();
      zone.classList.remove("dragging");
      try {
        const raw = event.dataTransfer.getData("application/json") || event.dataTransfer.getData("text/plain");
        add(await dropped(JSON.parse(raw)));
      } catch { ui.notifications.warn(msg("badDrop")); }
    });
    zone.addEventListener("click", event => {
      const data = event.target.closest("button")?.dataset;
      if (!data) return;
      if (data.add) return add(values(collection(data.add)));
      if (data.clear !== undefined) selected.clear();
      if (data.remove) selected.delete(data.remove);
      if (data.reset) for (const [id, doc] of selected) if (doc.documentName === data.reset) selected.delete(id);
      render();
    });
    search.addEventListener("input", render);
    filter.addEventListener("change", render);
    render();
    return () => [...selected.values()].filter(current);
  });
}

function settingsDialog(run, Picker) {
  const storageKey = "world-to-module-2:" + game.world.id;
  const saved = { destFolder: "modules/" + game.world.id + "-adventure", structure: "standard", naming: "original",
    conflictPolicy: "rename", excludeSystems: true, excludeCore: true, customExcludes: "", scanText: true,
    concurrency: 2, maxFileMiB: 250 };
  try { Object.assign(saved, JSON.parse(localStorage.getItem(storageKey))); } catch { /* Optional preferences. */ }
  const flags = ["excludeSystems", "excludeModules", "excludeCore", "includeExternal", "scanText"];
  const select = (name, choices) => `<label>${label(name)}<select name="${name}">${choices.map(value =>
    `<option value="${value}" ${String(saved[name]) === String(value) ? "selected" : ""}>${typeof value === "number" ? value : label(value)}</option>`
  ).join("")}</select></label>`;
  return step(run, "settings", `
    <strong>${label("folder")}</strong>
    <div class="wtm-row"><input required type="text" name="destFolder" value="${esc(saved.destFolder)}">
      <button type="button" data-browse><i class="fas fa-folder-open"></i>${esc(t("video_browse"))}</button></div>
    <small>${label("hint")}</small><small class="wtm-warning" role="alert"></small>
    ${select("structure", ["preserve", "standard", "simple"])}
    ${select("naming", ["original", "entity"])}
    <fieldset><legend>${label("exclude")}</legend>
      ${flags.map(key => `<label><input type="checkbox" name="${key}" ${saved[key] ? "checked" : ""}> ${label(key)}</label>`).join("")}
      <label>${label("custom")}<textarea rows="3" name="customExcludes">${esc(saved.customExcludes)}</textarea></label>
    </fieldset>
    ${select("conflictPolicy", ["rename", "reuse", "overwrite"])}
    <div class="wtm-row">${select("concurrency", [1, 2, 3, 4])}
      <label>${label("limit")}<input type="number" name="maxFileMiB" required min="1" max="4096" value="${Number(saved.maxFileMiB) || 250}"></label></div>
    <small>${label("license")}</small>`, "preflight", root => {
    const field = name => root.querySelector('[name="' + name + '"]');
    const input = field("destFolder");
    function validate() {
      let error = "";
      try { destination(input.value); } catch (e) { error = e.message; }
      root.querySelector(".wtm-warning").textContent = error;
      root.querySelector('[data-action="next"]').disabled = !!error;
    }
    input.addEventListener("input", validate);
    validate();
    root.querySelector("[data-browse]").addEventListener("click", () => {
      new Picker({ type: "folder", current: input.value || "modules/", callback: path => {
        input.value = path;
        validate();
      } }).render(true);
    });
    return () => {
      const settings = { destFolder: destination(input.value) };
      for (const key of flags) settings[key] = field(key).checked;
      for (const key of ["structure", "naming", "conflictPolicy", "customExcludes"]) settings[key] = field(key).value;
      settings.concurrency = Number(field("concurrency").value);
      settings.maxFileMiB = Math.min(4096, Math.max(1, Number(field("maxFileMiB").value) || 250));
      try { localStorage.setItem(storageKey, JSON.stringify(settings)); } catch { /* Optional preferences. */ }
      return settings;
    };
  });
}

function preview({ included, excluded, already }, settings) {
  const stats = {
    files: included.length, refs: included.reduce((n, e) => n + e.refs.length, 0),
    patterns: included.filter(e => e.wildcard).length, external: included.filter(e => e.external).length,
    excluded: excluded.length, skipped: excluded.reduce((n, e) => n + e.references, 0), already: already.length
  };
  return `<strong>${esc(settings.destFolder)} · ${label(settings.conflictPolicy)}</strong>
    <div class="wtm-stats">${Object.entries(stats).map(([key, n]) => `<span>${label(key)} <b>${n}</b></span>`).join("")}</div>
    <p>${label("preview")}</p><small>${label("private")}</small>`;
}

async function convert(run, Picker, scan, settings) {
  const { signal } = run.controller;
  const dialog = new run.Dialog({
    window: { title: msg("title"), icon: "fas fa-box-archive" }, position: { width: Math.min(700, innerWidth - 30) },
    content: wrap('<progress max="100"></progress><strong role="status"></strong><div class="wtm-list" role="log"></div><div class="wtm-stats"></div>'),
    buttons: [{ ...cancel(), callback: () => { if (!run.done) run.controller.abort(); } }]
  });
  run.dialog = dialog;
  dialog.addEventListener("close", () => { if (!run.done) run.controller.abort(); }, { once: true });
  await dialog.render({ force: true });
  const root = dialog.element.querySelector(".wb-wtm");
  function log(text, error) {
    const list = root.querySelector(".wtm-list");
    const line = document.createElement("div");
    line.textContent = text;
    if (error) line.className = "wtm-warning";
    list.append(line);
    if (list.childElementCount > 300) list.firstChild.remove();
    list.scrollTop = list.scrollHeight;
  }
  function progress(phase, i, total, stats) {
    run.phase = phase;
    const [base, range] = { planning: [0, 20], copying: [20, 50], saving: [70, 5], updating: [75, 25], done: [100, 0] }[phase];
    root.querySelector("progress").value = base + range * i / total;
    root.querySelector("[role=status]").textContent = msg(phase) + (total > 1 ? " " + i + "/" + total : "");
    root.querySelector(".wtm-stats").innerHTML = ["copiedFiles", "reusedFiles", "failedFiles", "updatedReferences", "updatedDocuments"]
      .map(key => `<span>${label(key)} <b>${stats[key]}</b></span>`).join("");
  }
  try {
    const report = await transfer(scan, settings, { Picker, signal, world: game.world, progress, log,
      request: fetch, route: path => foundry.utils.getRoute(path) });
    progress("done", 1, 1, report.statistics);
    const warning = report.failures.length || report.updateErrors.length || !report.reportPath;
    ui.notifications[warning ? "warn" : "info"](msg("summary", report.statistics) + (warning ? " " + msg("errors") : ""));
    return report;
  } catch (error) {
    root.querySelector("[role=status]").textContent = error.message;
    throw error;
  } finally {
    run.done = true;
    const button = dialog.element?.querySelector('[data-action="cancel"]');
    if (button) button.textContent = t("close");
  }
}

export async function worldToModule() {
  const { game, foundry, ui } = globalThis;
  const Dialog = foundry?.applications?.api?.DialogV2;
  const Picker = foundry?.applications?.apps?.FilePicker?.implementation;
  if (!game?.user?.isGM || !game.world?.id || !Dialog || !Picker) {
    ui?.notifications?.warn(msg(game?.user?.isGM ? "unavailable" : "gm"));
    return null;
  }
  if (active) {
    const previous = active;
    const restart = await confirm({ Dialog }, "busy", label("restart", {
      phase: msg(previous.phase), time: previous.time }), "resetRun");
    if (!restart || active !== previous) return null;
    previous.controller.abort();
    await previous.dialog?.close();
    await previous.finished;
    if (active) return null;
  }
  const { promise, resolve } = Promise.withResolvers();
  const run = active = { Dialog, controller: new AbortController(), finished: promise, time: new Date().toLocaleString() };
  const { signal } = run.controller;
  try {
    const v = Number(game.release?.generation);
    if (v && v !== 14 && !await confirm(run, "version", label("unsupported", { v }), "next")) return null;
    if (signal.aborted || !await confirm(run, "backup", `<strong>${esc(game.world.title)} · Data/worlds/${esc(game.world.id)}</strong>
      <p>${label("backupHint")}</p>`, "backedUp")) return null;
    if (signal.aborted) return null;
    const docs = await selectDocuments(run);
    if (!docs?.length || signal.aborted) return null;
    const settings = await settingsDialog(run, Picker);
    if (!settings || signal.aborted) return null;
    const scan = scanAssets(docs.filter(current), settings, { origin: location.origin, route: game.data?.options?.route });
    if (!scan.included.length) {
      ui.notifications.warn(msg("empty"));
      return null;
    }
    if (!await confirm(run, "preflight", preview(scan, settings), "start") || signal.aborted) return null;
    return await convert(run, Picker, scan, settings);
  } catch (error) {
    if (signal.aborted) ui.notifications.warn(msg("cancelled"));
    else ui.notifications.error(esc(msg("title") + " — " + error.message));
    return null;
  } finally {
    if (active === run) active = null;
    resolve();
  }
}
