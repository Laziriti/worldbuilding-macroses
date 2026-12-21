import { t } from "../../shared/core/i18n.mjs";

function visible(tile) {
  return !tile.hidden && (tile.alpha ?? 1) > 0.01;
}

function visibilityState(tile, op, id, presentation) {
  let show;
  switch (op) {
    case "mode": show = visible(tile); break;
    case "toggle": show = !visible(tile); break;
    case "solo": show = tile.id === id; break;
    case "show": show = true; break;
    case "hide": show = false; break;
    default: throw new Error("Unknown tile operation");
  }
  if (presentation) return { hidden: false, alpha: show ? 1 : 0 };
  const resetAlpha = op === "mode" || (show && tile.alpha <= 0.01);
  return { hidden: !show, alpha: resetAlpha ? 1 : tile.alpha ?? 1 };
}

function filename(src) {
  if (!src) return t("tiles_missing");
  const name = src.split(/[?#]/)[0].split("/").pop();
  try { return decodeURIComponent(name); }
  catch { return name; }
}

function content() {
  const label = key => foundry.utils.escapeHTML(t("tiles_" + key));
  return `<div class="wb-tiles">
    <div class="tile-mode">
      <label><input type="checkbox" checked> ${label("mode")}</label>
      <span></span>
    </div>
    <p>${label("hint")}</p>
    <div class="tile-grid"></div>
    <small role="status">${label("loading")}</small>
    <div class="tile-actions">
      <button type="button" data-op="show"><i class="fas fa-eye"></i>${label("show")}</button>
      <button type="button" data-op="hide"><i class="fas fa-eye-slash"></i>${label("hide")}</button>
      <button type="button" data-op="restore"><i class="fas fa-undo"></i>${label("restore")}</button>
    </div>
  </div>`;
}

async function previews(root, sources) {
  const helper = foundry.helpers?.media?.ImageHelper ?? globalThis.ImageHelper;
  const queue = sources.entries();
  let count = 0;
  async function worker() {
    for (const [src, images] of queue) {
      if (!root.isConnected) return;
      let thumb;
      try {
        const result = await helper?.createThumbnail(src, {
          width: 300, height: 300, format: "image/webp", quality: 0.7
        });
        thumb = result?.thumb;
      } catch (error) {
        console.warn("Tile switcher thumbnail", src, error);
      }
      if (thumb) count++;
      for (const img of images) img.src = thumb || src;
    }
  }
  await Promise.all(Array.from({ length: Math.min(4, sources.size) }, worker));
  root.querySelector("small").textContent = t("tiles_ready", { n: count });
}

function bind(dialog, scene, background) {
  const root = dialog.element.querySelector(".wb-tiles");
  const mode = root.querySelector("input");
  const grid = root.querySelector(".tile-grid");
  const sources = new Map();
  const original = new Map();
  const tiles = [...scene.tiles.contents].sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0));
  let presentation = true;
  let busy = false;

  function card(id, src, index, name) {
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.tile = id;
    button.title = name;
    button.innerHTML = '<span class="tile-preview"></span><b></b><em></em><span class="tile-name"></span>';
    button.querySelector("b").textContent = index;
    button.querySelector(".tile-name").textContent = name;
    const preview = button.querySelector(".tile-preview");
    preview.textContent = t("tiles_preview");
    if (src) {
      const img = new Image();
      img.alt = "";
      img.loading = "lazy";
      img.onerror = () => img.remove();
      preview.append(img);
      if (!sources.has(src)) sources.set(src, []);
      sources.get(src).push(img);
    }
    grid.append(button);
  }

  if (background) card("", background, "BG", t("tiles_bg"));
  tiles.forEach((tile, i) => {
    original.set(tile.id, { hidden: tile.hidden, alpha: tile.alpha ?? 1 });
    const src = tile.texture?.src;
    card(tile.id, src, "#" + (i + 1), filename(src));
  });

  function refresh() {
    mode.checked = presentation;
    root.querySelector(".tile-mode span").textContent = t(presentation ? "tiles_alpha" : "tiles_hiddenMode");
    const backgroundOnly = !scene.tiles.contents.some(visible);
    for (const button of grid.children) {
      const id = button.dataset.tile;
      const tile = scene.tiles.get(id);
      button.disabled = Boolean(id && !tile);
      const active = id ? tile && visible(tile) : backgroundOnly;
      button.setAttribute("aria-pressed", String(Boolean(active)));
      button.querySelector("em").textContent = active ? "✓ " + t("tiles_visible") : id ? t("tiles_hidden") : "";
    }
  }

  async function apply(op, id) {
    if (busy) return;
    if (canvas.scene !== scene || !game.user.isGM) return dialog.close();
    if (id && !scene.tiles.get(id)) return refresh();
    const next = op === "mode" ? mode.checked : op === "restore" ? false : presentation;
    const updates = [];
    for (const tile of scene.tiles.contents) {
      if (op === "toggle" && tile.id !== id) continue;
      const state = op === "restore" ? original.get(tile.id) : visibilityState(tile, op, id, next);
      if (!state) continue;
      if (state.hidden !== tile.hidden || state.alpha !== (tile.alpha ?? 1)) {
        updates.push({ _id: tile.id, ...state });
      }
    }
    busy = root.inert = true;
    try {
      if (updates.length) await scene.updateEmbeddedDocuments("Tile", updates);
      presentation = next;
      if (op === "restore") ui.notifications.info(t("tiles_restored"));
    } catch (error) {
      console.error("Tile switcher", error);
      ui.notifications.error(t("tiles_error"));
    } finally {
      busy = root.inert = false;
      refresh();
    }
  }

  mode.onchange = () => apply("mode");
  root.onclick = event => {
    const button = event.target.closest("button");
    if (!button) return;
    const { op, tile } = button.dataset;
    return apply(op || (tile && (event.ctrlKey || event.metaKey) ? "toggle" : "solo"), tile);
  };
  refresh();
  void previews(root, sources);
}

export async function tileSwitcher() {
  const { canvas, game, foundry, ui } = globalThis;
  const scene = canvas?.scene;
  const Dialog = foundry?.applications?.api?.DialogV2;
  const background = canvas?.level?.background?.src ?? scene?.background?.src;
  function warn(key) {
    ui?.notifications?.warn(t(key));
    return null;
  }
  if (!game?.user?.isGM) return warn("tiles_gm");
  if (!scene?.tiles) return warn("tiles_scene");
  if (!scene.tiles.contents.length && !background) return warn("tiles_empty");
  if (!Dialog) return warn("tiles_unavailable");
  const dialog = new Dialog({
    window: { title: t("tiles_title"), icon: "fas fa-layer-group", resizable: true },
    position: { width: Math.min(560, window.innerWidth - 24), height: "auto" },
    content: content(),
    buttons: [{ action: "close", label: t("close"), icon: "fas fa-times" }]
  });
  dialog.addEventListener("render", () => bind(dialog, scene, background), { once: true });
  await dialog.render({ force: true });
  return dialog;
}
