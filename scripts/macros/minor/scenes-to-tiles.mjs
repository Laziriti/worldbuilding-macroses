import { t } from "../../shared/core/i18n.mjs";
import { assetPath, background, createSceneTiles, droppedScenes } from "../../shared/scenes-to-tiles.mjs";

let active;
const defaults = { skipCurrent: false, hideRest: true, lockTiles: true };
const modes = ["fit", "original", "source-scene"];
const label = (key, data) => foundry.utils.escapeHTML(t("sc2t_" + key, data));
const button = (key, icon) => `<button type="button" data-op="${key}" title="${label(key)}">
  <i class="fas fa-${icon}"></i>${["up", "down", "remove"].includes(key) ? "" : label(key)}</button>`;

function form(scene) {
  return `<div class="wb-sc2t">
    <div class="sc-drop"><i class="fas fa-folder-open"></i> ${label("drop")}
      <div role="status"></div>
    </div>
    <div class="sc-list"></div>
    <div class="sc-options">
      <label>${label("size")} <select name="sizeMode">
        ${modes.map(mode => `<option value="${mode}">${label(mode)}</option>`).join("")}
      </select></label>
      ${Object.keys(defaults).map(key =>
        `<label><input type="checkbox" name="${key}"> ${label(key)}</label>`).join("")}
    </div>
    <small>${label("note", { name: scene.name })}</small>
    <div class="sc-actions">${button("reverse", "arrows-up-down")}${button("clear", "trash")}${button("create", "check")}</div>
  </div>`;
}

function bind(root, scene, signal) {
  const list = root.querySelector(".sc-list");
  const drop = root.querySelector(".sc-drop");
  const status = root.querySelector('[role="status"]');
  const field = key => root.querySelector(`[name="${key}"]`);
  const action = key => root.querySelector(`[data-op="${key}"]`);
  const key = `scene-to-tiles:preferences:${game.world.id}:${game.user.id}`;
  const entries = [];
  const targetBackground = canvas.level?.background?.src || background(scene);
  let busy = false;
  let dragging = null;
  let saved;
  try { saved = JSON.parse(localStorage.getItem(key)); } catch {}
  field("sizeMode").value = modes.includes(saved?.sizeMode) ? saved.sizeMode : "fit";
  for (const [name, fallback] of Object.entries(defaults)) {
    field(name).checked = typeof saved?.[name] === "boolean" ? saved[name] : fallback;
  }

  function preferences() {
    const options = { sizeMode: field("sizeMode").value };
    for (const name of Object.keys(defaults)) options[name] = field(name).checked;
    try { localStorage.setItem(key, JSON.stringify(options)); } catch {}
    return options;
  }

  function skip(entry) {
    return entry.uuid === scene.uuid || entry.src === targetBackground;
  }

  function render() {
    list.replaceChildren();
    entries.forEach((entry, index) => {
      const row = document.createElement("div");
      row.className = "sc-row";
      row.draggable = true;
      row.dataset.index = index;
      row.innerHTML = `<b>${index + 1}</b><div><strong></strong><small></small></div>
        ${button("up", "arrow-up")}${button("down", "arrow-down")}${button("remove", "times")}`;
      const name = row.querySelector("strong");
      name.title = name.textContent = entry.name;
      const file = row.querySelector("small");
      file.title = entry.src;
      const filename = entry.src.split("/").pop();
      try { file.textContent = decodeURIComponent(filename); }
      catch { file.textContent = filename; }
      if (entry.thumb) {
        const img = new Image();
        img.alt = "";
        img.loading = "lazy";
        img.draggable = false;
        img.onerror = () => img.remove();
        img.src = assetPath(entry.thumb);
        row.insertBefore(img, name.parentElement);
      }
      row.querySelector('[data-op="up"]').disabled = index === 0;
      row.querySelector('[data-op="down"]').disabled = index === entries.length - 1;
      list.append(row);
    });
    action("reverse").disabled = entries.length < 2;
    action("clear").disabled = action("create").disabled = !entries.length;
    status.textContent = t("sc2t_count", { n: entries.length });
  }

  root.onchange = () => {
    if (preferences().skipCurrent) {
      for (let i = entries.length - 1; i >= 0; i--) {
        if (skip(entries[i])) entries.splice(i, 1);
      }
      render();
    }
  };

  async function run(creating, task) {
    if (busy || signal.aborted) return;
    busy = root.inert = true;
    status.textContent = t(creating ? "sc2t_creating" : "sc2t_loading");
    try {
      await task(preferences());
    } catch (error) {
      console.error("Scenes to Tiles", error);
      if (!signal.aborted) {
        const message = error.message || t(creating ? "sc2t_failed" : "sc2t_loadFailed");
        ui.notifications.error(foundry.utils.escapeHTML(message));
      }
    } finally {
      busy = root.inert = false;
      if (!signal.aborted) render();
    }
  }

  function move(from, to) {
    const [item] = entries.splice(from, 1);
    entries.splice(to, 0, item);
  }

  root.onclick = event => {
    if (busy) return;
    const control = event.target.closest("button");
    if (!control || control.disabled) return;
    const index = Number(control.closest(".sc-row")?.dataset.index);
    switch (control.dataset.op) {
      case "up": move(index, index - 1); break;
      case "down": move(index, index + 1); break;
      case "remove": entries.splice(index, 1); break;
      case "reverse": entries.reverse(); break;
      case "clear": entries.length = 0; break;
      case "create": return run(true, async options => {
        const n = await createSceneTiles({ scene, entries, options, signal });
        if (n != null) ui.notifications.info(t("sc2t_done", { n }));
      });
    }
    render();
  };

  function clearMarks() {
    drop.classList.remove("sc-hover");
    for (const row of list.querySelectorAll("[data-edge]")) delete row.dataset.edge;
  }
  list.ondragstart = event => {
    dragging = event.target.closest(".sc-row");
    if (!dragging || busy) return event.preventDefault();
    event.dataTransfer.setData("text/x-sc2t-reorder", dragging.dataset.index);
    event.dataTransfer.effectAllowed = "move";
    dragging.classList.add("sc-dragging");
  };
  list.ondragend = () => {
    dragging?.classList.remove("sc-dragging");
    dragging = null;
    clearMarks();
  };
  const after = (row, event) => {
    const rect = row.getBoundingClientRect();
    return event.clientY >= rect.top + rect.height / 2;
  };
  root.ondragover = event => {
    if (busy) return;
    event.preventDefault();
    clearMarks();
    event.dataTransfer.dropEffect = dragging ? "move" : "copy";
    const row = event.target.closest(".sc-row");
    if (!dragging) drop.classList.add("sc-hover");
    else if (row) row.dataset.edge = after(row, event) ? "bottom" : "top";
  };
  root.ondragleave = event => {
    if (!root.contains(event.relatedTarget)) clearMarks();
  };
  root.ondrop = event => {
    event.preventDefault();
    event.stopPropagation();
    clearMarks();
    if (busy) return;
    if (dragging) {
      const row = event.target.closest(".sc-row");
      const from = Number(dragging.dataset.index);
      list.ondragend();
      if (!row) return;
      const to = Number(row.dataset.index) + Number(after(row, event));
      move(from, from < to ? to - 1 : to);
      return render();
    }
    let data;
    try { data = JSON.parse(event.dataTransfer.getData("text/plain")); }
    catch { return ui.notifications.warn(t("sc2t_invalid")); }
    return run(false, async options => {
      const docs = await droppedScenes(data, game, foundry.utils.fromUuid ?? globalThis.fromUuid);
      if (signal.aborted) return;
      if (!docs) return ui.notifications.warn(t("sc2t_invalid"));
      const seen = new Set(entries.map(entry => entry.uuid));
      const before = entries.length;
      for (const doc of docs) {
        if (!doc.uuid || seen.has(doc.uuid)) continue;
        const { uuid, name, thumb, width, height } = doc;
        const src = uuid === scene.uuid ? targetBackground : background(doc);
        const entry = { uuid, name, thumb, width, height, src };
        if (!entry.src || (options.skipCurrent && skip(entry))) continue;
        entries.push(entry);
        seen.add(uuid);
      }
      const n = entries.length - before;
      if (n) ui.notifications.info(t("sc2t_count", { n }));
      else ui.notifications.warn(t("sc2t_empty"));
    });
  };
  render();
}

export async function scenesToTiles() {
  const { game, canvas, foundry, ui } = globalThis;
  const scene = canvas?.scene;
  const Dialog = foundry?.applications?.api?.DialogV2;
  const warning = !game?.user?.isGM ? "sc2t_gm" : !scene || !canvas.ready ? "sc2t_open"
    : !Dialog || !game.world || !scene.tiles || !scene.createEmbeddedDocuments ? "sc2t_unavailable" : null;
  if (warning) {
    ui?.notifications?.warn(t(warning));
    return null;
  }
  if (active) await active.close();
  const controller = new AbortController();
  const dialog = new Dialog({
    window: { title: t("sc2t_title"), icon: "fas fa-layer-group", resizable: true },
    position: { width: Math.min(540, window.innerWidth - 24), height: "auto" },
    content: form(scene),
    buttons: [{ action: "close", label: t("close"), icon: "fas fa-times" }]
  });
  active = dialog;
  dialog.addEventListener("render", () => bind(dialog.element.querySelector(".wb-sc2t"), scene, controller.signal), { once: true });
  dialog.addEventListener("close", () => {
    controller.abort();
    if (active === dialog) active = null;
  }, { once: true });
  await dialog.render({ force: true });
  return dialog;
}
