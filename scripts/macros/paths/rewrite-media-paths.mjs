import { t } from "../../shared/core/i18n.mjs";
import { groups, category, expandDrop, buildQueue, processQueue } from "../../shared/assets/media-paths.mjs";

const flag = "pathConverterSettings";
const defaults = {
  processingMode: "types",
  entities: { journals: true, scenes: true, actors: true, items: true, cards: true, rollTables: true,
    playlists: true, sceneTokens: false, sceneTiles: false, sceneNotes: false, ambientSounds: true, actorItems: true },
  operations: { extension: true, path: false },
  formats: { image: "avif", audio: "opus" },
  path: { from: "", to: "", mode: "prefix", caseSensitive: true },
  options: { ignoreOnline: true, exclusions: "systems", journalHTML: true, sceneThumbs: false, dryRun: true }
};
const formats = { image: ["AVIF", "WebP", "WebM", "PNG", "JPG", "JPEG", "GIF", "APNG"],
  audio: ["Opus", "OGG", "WebM", "MP3", "WAV", "FLAC", "AAC"] };
const msg = (key, data) => t("paths_" + key, data);
const esc = value => foundry.utils.escapeHTML(String(value));
const label = (key, data) => esc(msg(key, data));
const groupName = key => groups[key][2] + " " + (groups[key][3] ? label(key) : esc(t("wtm_" + groups[key][0])));

function form() {
  const box = (key, text = label(key)) => `<label><input type="checkbox" name="${key}"> ${text}</label>`;
  const input = (key, hint) => `<label>${label(key)} <input type="text" name="${key}" placeholder="${hint}"></label>`;
  const select = (key, choices, format = label) => `<label>${label(key)} <select name="${key}">
    ${choices.map(value => `<option value="${value.toLowerCase()}">${format(value)}</option>`).join("")}
  </select></label>`;
  return `<div class="wb-paths">
    <div class="mp-row">${["types", "dropped", "both"].map(mode =>
      `<label><input type="radio" name="processingMode" value="${mode}"> ${label(mode)}</label>`).join("")}</div>
    <section data-section="types" class="mp-grid">
      ${Object.keys(groups).map(key => box(key, groupName(key))).join("")}
    </section>
    <section data-section="dropped">
      <div class="mp-drop">${label("drop")}</div>
      <div class="mp-list"></div>
      <div class="mp-row"><span role="status"></span><button type="button" class="mp-clear">${esc(t("sc2t_clear"))}</button></div>
    </section>
    <section>${box("actorItems")}${box("journalHTML")}${box("sceneThumbs")}</section>
    <section>${box("extension")}
      <div data-section="extension" class="mp-row">
        ${Object.entries(formats).map(([key, choices]) => select(key, choices, value => value)).join("")}
        <small>maps/city.png?v=2 → maps/city.avif?v=2</small>
      </div>
      ${box("path")}
      <div data-section="path">
        ${input("from", "worlds/my-world/old-assets/")}${input("to", "worlds/my-world/new-assets/")}
        <div class="mp-row">${select("mode", ["prefix", "first", "all"])}${box("caseSensitive")}</div>
        <small>${label("hint")}</small>
      </div>
    </section>
    <section>${box("ignoreOnline")}${input("exclusions", "systems, modules/my-module, .svg")}
      <strong>${box("dryRun")}</strong><small>${label("warning")}</small>
    </section>
  </div>`;
}

function bind(root, selected) {
  const field = key => root.querySelector(`[name="${key}"]`);
  const mode = () => root.querySelector('[name="processingMode"]:checked').value;
  const saved = game.user.getFlag("world", flag);
  const settings = structuredClone(defaults);
  const radio = Array.from(root.querySelectorAll('[name="processingMode"]'));
  (radio.find(input => input.value === saved?.processingMode) ?? radio[0]).checked = true;
  function fields(read) {
    for (const [section, options] of Object.entries(settings)) {
      if (section === "processingMode") continue;
      for (const key of Object.keys(options)) {
        const input = field(key);
        const prop = input.type === "checkbox" ? "checked" : "value";
        if (read) options[key] = prop === "checked" ? input.checked : input.value.trim();
        else {
          input[prop] = saved?.[section]?.[key] ?? options[key];
          if (input.selectedIndex === -1) input.value = options[key];
        }
      }
    }
  }
  fields(false);
  function sync() {
    for (const section of root.querySelectorAll("[data-section]")) {
      const key = section.dataset.section;
      section.hidden = key in defaults.operations ? !field(key).checked : mode() !== "both" && mode() !== key;
    }
  }
  root.addEventListener("change", sync);
  sync();

  const list = root.querySelector(".mp-list");
  const zone = root.querySelector(".mp-drop");
  function refresh() {
    root.querySelector('[role="status"]').textContent = msg("count", { n: selected.size });
    list.innerHTML = Array.from(selected.values(), ({ doc, folder }) =>
      `<button type="button" data-remove="${esc(doc.uuid)}" title="${esc(t("sc2t_remove"))} ${esc(folder)}">
        ${groups[category(doc)][2]} ${esc(doc.name || doc.uuid)} ×</button>`).join("");
  }
  list.onclick = event => {
    selected.delete(event.target.closest("button")?.dataset.remove);
    refresh();
  };
  root.querySelector(".mp-clear").onclick = () => { selected.clear(); refresh(); };
  zone.ondragover = event => { event.preventDefault(); zone.classList.add("over"); };
  zone.ondragleave = () => zone.classList.remove("over");
  zone.ondrop = async event => {
    event.preventDefault();
    event.stopPropagation();
    zone.classList.remove("over");
    const previous = selected.size;
    try {
      const data = JSON.parse(event.dataTransfer.getData("text/plain"));
      for (const uuid of data.uuids ?? [data.uuid ?? (data.type === "Folder" && data.id && "Folder." + data.id)]) {
        if (uuid) expandDrop(await resolveDocument(uuid), game.folders, selected);
      }
    } catch (error) { console.warn("rewriteMediaPaths", error); }
    refresh();
    if (previous === selected.size) ui.notifications.warn(msg("emptyDrop"));
  };
  refresh();
  return () => {
    fields(true);
    settings.processingMode = mode();
    return settings;
  };
}

function configure(Dialog, selected) {
  return new Promise((resolve, reject) => {
    let read, result = null;
    const dialog = new Dialog({
      window: { title: msg("title"), icon: "fas fa-file-pen", resizable: true },
      position: { width: Math.min(800, innerWidth - 24), height: "auto" },
      content: form(),
      buttons: [
        { action: "run", label: msg("run"), callback: () => { result = read(); } },
        { action: "cancel", label: t("cancel") }
      ]
    });
    dialog.addEventListener("render", () => {
      try { read = bind(dialog.element.querySelector(".wb-paths"), selected); }
      catch (error) { reject(error); dialog.close(); }
    }, { once: true });
    dialog.addEventListener("close", () => resolve(result), { once: true });
    Promise.resolve(dialog.render({ force: true })).catch(reject);
  });
}

function report(config, { statistics, errors, dryRun }) {
  const columns = ["scanned", "updated", "unchanged", "changedReferences", "pathChanges", "extensionChanges",
    "skippedOnline", "skippedExcluded", "ignoredSpecial", "errors"];
  const total = Object.fromEntries(columns.map(key => [key, Object.values(statistics).reduce((n, row) => n + row[key], 0)]));
  const rows = Object.entries(statistics).map(([key, row]) => `<details><summary>${groupName(key)} ·
    ${label(dryRun ? "planned" : "updated")} ${row.updated} / ${row.scanned}</summary>
    <ul>${columns.filter(k => row[k] || ["scanned", "updated", "unchanged"].includes(k)).map(k =>
      `<li>${label(k === "updated" && dryRun ? "planned" : k)} — ${row[k]}</li>`).join("")}</ul></details>`);
  return `<div class="wb-paths"><strong>${label(config.processingMode)} · ${label("scanned")} ${total.scanned}</strong>
    ${config.operations.path ? `<code>${esc(config.path.from)} → ${esc(config.path.to)}</code>` : ""}
    ${config.operations.extension ? `<p>${label("extension")} · ${esc(config.formats.image)} / ${esc(config.formats.audio)}</p>` : ""}
    <section>${label(dryRun ? "planned" : "updated")} ${total.updated} · ${label("changedReferences")} ${total.changedReferences}
      · ${label("errors")} ${errors.length}</section>
    ${rows.join("")}
    ${dryRun ? `<p>${label("previewHint")}</p>` : ""}
    ${errors.length ? `<details open><summary>${label("failed")}</summary><ul>${errors.slice(0, 20).map(e =>
      `<li>${esc(e)}</li>`).join("")}</ul></details>` : ""}</div>`;
}

const resolveDocument = uuid => (foundry.utils.fromUuid ?? globalThis.fromUuid)(uuid);

export async function rewriteMediaPaths() {
  const { game, ui, foundry } = globalThis;
  const Dialog = foundry?.applications?.api?.DialogV2;
  function warn(key) {
    ui?.notifications?.warn(msg(key));
    return null;
  }
  if (!game?.user?.isGM) return warn("gm");
  if (!game.world || !Dialog) return warn("unavailable");
  const selected = new Map();
  const config = await configure(Dialog, selected);
  if (!config) return null;
  const { operations, path, options, processingMode } = config;
  if (!operations.extension && !operations.path) return warn("noAction");
  if (operations.path && !path.from) return warn("noFrom");
  if (operations.path && path.from === path.to && path.caseSensitive) return warn("same");
  const dropped = [];
  if (processingMode !== "types") {
    for (const uuid of selected.keys()) {
      const doc = await resolveDocument(uuid).catch(() => null);
      if (!doc) return warn("missing");
      dropped.push(doc);
    }
  }
  const queue = buildQueue(game, config, dropped);
  if (!queue.length) return warn("empty");
  await game.user.setFlag("world", flag, config);
  if (!options.dryRun && !await Dialog.confirm({
    window: { title: msg("title") }, rejectClose: false, defaultYes: false,
    content: `<p>${label("confirm", { n: queue.length })}</p>`
  })) return null;
  if (!game.user.isGM) return warn("gm");
  ui.notifications.info(msg(options.dryRun ? "checking" : "writing", { n: queue.length }));
  const result = await processQueue(queue, config);
  const title = msg(options.dryRun ? "preview" : "done");
  if (result.errors.length) ui.notifications.warn(msg("failed"));
  else ui.notifications.info(title);
  await Dialog.prompt({ window: { title }, content: report(config, result), rejectClose: false,
    position: { width: Math.min(680, innerWidth - 24) }, ok: { label: t("close") } });
  return result;
}
