import { previewPlayer } from "../../shared/music/music-preview.mjs";
import { t } from "../../shared/core/i18n.mjs";
import { id, parent, values, musicTree, musicSettings, preferences, playlist, requireWrite, transfer, writable } from "../../shared/music/music.mjs";
import { columnHeader, label, origin, player, renderTree, toolbar, types } from "../../shared/music/music-view.mjs";
import { createMusic, destination, removeMusic } from "../../shared/music/music-dialogs.mjs";

let current;

function report(error) {
  console.error("Music Manager", error);
  ui.notifications.error(foundry.utils.escapeHTML(error.message ?? String(error)));
}

function getPacks() {
  return values(game.packs).filter(pack => pack.documentName === "Playlist" && pack.visible !== false)
    .sort((a, b) => {
      const [rank, name] = origin(a);
      const [other, group] = origin(b);
      return rank - other || name.localeCompare(group) || a.title.localeCompare(b.title);
    });
}

function library() {
  const cache = new Map();
  async function load(pack) {
    if (!pack) return {
      tree: musicTree(values(game.folders).filter(f => f.type === "Playlist" && !f.pack), values(game.playlists)),
      docs: new Map()
    };
    if (!cache.has(pack)) {
      const request = pack.getIndex({ fields: ["name", "folder"] }).then(index => ({
        tree: musicTree(values(pack.folders).filter(f => !f.type || f.type === "Playlist"), values(index)),
        docs: new Map(), pending: new Map()
      }));
      cache.set(pack, request);
      request.catch(() => { if (cache.get(pack) === request) cache.delete(pack); });
    }
    return cache.get(pack);
  }
  async function prepare(pack, col, expand) {
    const data = await load(pack);
    const queue = [];
    function visit(node) {
      if (expand && node.doc) col.open.add("folder:" + id(node.doc));
      for (const entry of node.lists) {
        const key = id(entry);
        if (expand) col.open.add("playlist:" + key);
        if (pack && !data.docs.has(key) && (col.query.trim() || col.open.has("playlist:" + key))) queue.push(key);
      }
      node.children.forEach(visit);
    }
    visit(data.tree);
    async function worker() {
      while (queue.length) {
        const key = queue.pop();
        if (!data.pending.has(key)) data.pending.set(key, playlist(pack, key)
          .then(doc => data.docs.set(key, doc)).finally(() => data.pending.delete(key)));
        await data.pending.get(key);
      }
    }
    await Promise.all(Array.from({ length: Math.min(6, queue.length) }, worker));
    return data;
  }
  return { load, prepare, cache };
}

export async function musicManager() {
  if (!game.user?.isGM || !game.playlists || !game.folders || !game.packs || !CONFIG.Playlist?.documentClass || !CONFIG.Folder?.documentClass) {
    ui.notifications.warn(t("musicAccess"));
    return null;
  }
  if (current) {
    if (current.minimized) await current.maximize();
    current.bringToFront();
    return current;
  }
  const settings = musicSettings();
  const { state, save } = settings;
  const { cache, load, prepare } = library();
  const hooks = [];
  const pending = new Set();
  let root, preview, dragging, resizeTimer, hookTimer;
  const columns = state.columns;
  function reset(col) {
    clearTimeout(col.timer);
    Object.assign(col, { open: new Set(), limits: new Map(), query: "", generation: 0 });
  }
  columns.forEach(reset);

  function source(col) {
    if (col.mode === "world") return null;
    const pack = game.packs.get(col.packId);
    if (!pack || pack.documentName !== "Playlist" || pack.visible === false) throw Error(t("musicNoPack"));
    return pack;
  }

  async function refresh(col, expand = false) {
    const area = col.element.querySelector(".mm-tree");
    const generation = ++col.generation;
    const valid = () => root && generation === col.generation && col.element.contains(area);
    if (!col.packId && col.mode === "compendium") {
      area.innerHTML = label("NoPack");
      return;
    }
    try {
      const pack = source(col);
      const { tree, docs } = await prepare(pack, col, expand);
      if (!valid()) return;
      const { html, refs } = renderTree(col, pack, tree, docs, preview.uuid);
      const scroll = area.scrollTop;
      area.innerHTML = html;
      for (const item of area.querySelectorAll(".mm-item")) item.ref = refs[item.dataset.index];
      area.scrollTop = scroll;
    } catch (error) {
      if (valid()) { area.innerHTML = label("Failed"); report(error); }
    }
  }

  function layout() {
    root.style.setProperty("--mm-size", state.fontSize + "px");
    root.style.setProperty("--mm-width", state.maxColumnWidth + "px");
    root.querySelector(".mm-bar").innerHTML = toolbar(state);
    root.querySelector('[data-mm="add"]').disabled = columns.length >= 8;
  }

  function rebuild() {
    if (!root) return;
    layout();
    const packs = getPacks();
    const container = root.querySelector(".mm-columns");
    const left = container.scrollLeft;
    const focused = document.activeElement;
    const active = focused?.closest(".mm-column")?.column;
    const caret = focused?.selectionStart;
    const elements = columns.map(col => {
      if (!packs.some(p => p.collection === col.packId)) col.packId = packs[0]?.collection ?? null;
      const scroll = col.element?.querySelector(".mm-tree").scrollTop ?? 0;
      const el = col.element = document.createElement("section");
      el.className = "mm-column " + col.mode;
      el.column = col;
      el.innerHTML = columnHeader(col, packs, columns.length > 2);
      const area = el.querySelector(".mm-tree");
      area.innerHTML = label("Loading");
      refresh(col).then(() => { area.scrollTop = scroll; });
      return el;
    });
    container.replaceChildren(...elements);
    container.scrollLeft = left;
    if (columns.includes(active) && focused.type === "search") {
      const input = active.element.querySelector("input");
      input.focus({ preventScroll: true });
      input.setSelectionRange(caret, caret);
    }
  }

  function changed(pack) {
    pending.delete(pack);
    if (pack) cache.delete(pack);
    if (!root) return;
    for (const col of columns) {
      if (pack ? col.mode === "compendium" && col.packId === pack.collection : col.mode === "world") refresh(col);
    }
  }

  async function action(key, col, ref) {
    if (key === "stop") return preview.stop();
    if (key === "pause") return preview.toggle();
    if (key === "preview") return preview.start(ref);
    if (key === "add" && columns.length < 8) {
      const next = { mode: "world", packId: null };
      reset(next);
      columns.push(next);
      rebuild();
      const container = root.querySelector(".mm-columns");
      container.scrollLeft = container.scrollWidth;
      return save();
    }
    if (key === "remove" && columns.length > 2) {
      clearTimeout(col.timer);
      columns.splice(columns.indexOf(col), 1);
      rebuild();
      return save();
    }
    if (key === "world" || key === "compendium") {
      if (key === col.mode) return;
      col.mode = key;
      reset(col);
      rebuild();
      return save();
    }
    if (!col) {
      const [group, mode] = key.split("-");
      if (Object.hasOwn(state.modes, group)) state.modes[group] = mode;
      else {
        const delta = key.endsWith("+") ? 1 : -1;
        if (key.startsWith("Font")) state.fontSize = Math.max(10, Math.min(18, state.fontSize + delta));
        else state.maxColumnWidth = Math.max(260, Math.min(900, state.maxColumnWidth + delta * 25));
      }
      layout();
      return save();
    }
    if (key === "refresh") {
      cache.delete(game.packs.get(col.packId));
      return rebuild();
    }
    if (key === "collapse") col.open.clear();
    if (key === "collapse" || key === "expand") return refresh(col, key === "expand");
    if (key === "toggle") {
      const token = ref.type + ":" + id(ref.doc);
      if (col.open.has(token)) col.open.delete(token);
      else col.open.add(token);
      return refresh(col);
    }
    if (key === "more") {
      const token = id(ref.doc);
      col.limits.set(token, (col.limits.get(token) ?? 50) + 50);
      return refresh(col);
    }
    if (key === "import" || key === "export") {
      const choice = await destination(ref, ref.pack ? [null] : getPacks().filter(writable), load);
      if (!choice) return;
      await transfer(ref, choice.pack, choice.target);
      return changed(choice.pack);
    }
    const pack = source(col);
    requireWrite(pack);
    if (key === "broadcast" && !pack) {
      const list = await playlist(null, ref.listId);
      const sound = list.sounds.get(id(ref.doc));
      if (!sound) throw Error(t("musicMissing"));
      if (sound.playing) await list.stopSound(sound);
      else await list.playSound(sound);
    } else if (key === "edit") {
      const doc = ref.type === "playlist" ? await playlist(pack, id(ref.doc)) : ref.doc;
      if (!doc.sheet) throw Error(t("musicMissing"));
      return doc.sheet.render({ force: true });
    } else if (key === "duplicate") {
      await transfer(ref, pack, ref.listId ?? parent(ref.doc), false, true);
    } else if (key === "delete") {
      if (!await removeMusic(ref)) return;
    } else if (Object.hasOwn(types, key)) {
      if (!await createMusic(key, pack, ref ? id(ref.doc) : null, state.track)) return;
      if (key === "sound") save();
      if (ref) col.open.add(ref.type + ":" + id(ref.doc));
    }
    changed(pack);
  }

  function dropTarget(target) {
    const col = target.closest(".mm-column")?.column;
    if (!col || !dragging) return;
    let item = target.closest(".mm-item");
    const type = dragging.type === "sound" ? "playlist" : "folder";
    while (item && item.ref.type !== type) item = item.parentElement.closest(".mm-item");
    const pack = col.mode === "world" ? null : game.packs.get(col.packId);
    if (col.mode !== "world" && !pack) return;
    const move = !pack && !dragging.pack && state.modes[dragging.type + "s"] === "move";
    return { pack, move, target: item ? id(item.ref.doc) : null, highlight: item?.firstElementChild ?? col.element };
  }

  function clearDrag() {
    root?.querySelector(".mm-target")?.classList.remove("mm-target");
    dragging = null;
  }

  function bind() {
    preview = previewPlayer(root, { report, onVolume(value) {
      state.previewVolume = value;
      save();
    } });
    root.onclick = event => {
      const button = event.target.closest("[data-mm]");
      if (!button) return;
      event.stopPropagation();
      action(button.dataset.mm, button.closest(".mm-column")?.column, button.closest(".mm-item")?.ref).catch(report);
    };
    root.oninput = ({ target }) => {
      if (target.type !== "search") return;
      const col = target.closest(".mm-column").column;
      col.query = target.value;
      col.limits.clear();
      clearTimeout(col.timer);
      col.timer = setTimeout(() => refresh(col), 180);
    };
    root.onchange = ({ target }) => {
      if (target.tagName !== "SELECT") return;
      const col = target.closest(".mm-column").column;
      col.packId = target.value;
      reset(col);
      rebuild();
      save();
    };
    root.ondragstart = event => {
      dragging = event.target.closest(".mm-item")?.ref;
      if (!dragging) return;
      event.dataTransfer.effectAllowed = "copyMove";
      event.dataTransfer.setData("text/plain", JSON.stringify({ type: types[dragging.type], uuid: dragging.uuid }));
    };
    root.ondragend = clearDrag;
    root.ondragover = event => {
      if (!dragging) return;
      event.preventDefault();
      const drop = dropTarget(event.target);
      const previous = root.querySelector(".mm-target");
      if (previous !== drop?.highlight) previous?.classList.remove("mm-target");
      if (!drop || !writable(drop.pack) || (dragging.type === "sound" && !drop.target)) {
        event.dataTransfer.dropEffect = "none";
        return;
      }
      drop.highlight.classList.add("mm-target");
      event.dataTransfer.dropEffect = drop.move ? "move" : "copy";
    };
    root.ondrop = event => {
      if (!dragging) return;
      event.preventDefault();
      event.stopPropagation();
      try {
        const drop = dropTarget(event.target);
        if (drop) transfer(dragging, drop.pack, drop.target, drop.move).then(() => changed(drop.pack)).catch(report);
      } catch (error) { report(error); }
      finally { clearDrag(); }
    };
    rebuild();
  }

  function position() {
    const p = preferences(state, innerWidth, innerHeight);
    return { width: p.windowWidth, height: p.windowHeight, top: p.windowTop, left: p.windowLeft };
  }
  function resize() {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => { if (!app.minimized) app.setPosition(position()); }, 150);
  }
  function onUpdate(doc) {
    if (doc.documentName === "Folder" && doc.type !== "Playlist") return;
    const key = doc.pack ?? doc.parent?.pack ?? (typeof doc.collection === "string" ? doc.collection : null);
    const pack = key ? game.packs.get(key) : null;
    if (pack && pack.documentName !== "Playlist") return;
    pending.add(pack);
    clearTimeout(hookTimer);
    hookTimer = setTimeout(() => {
      for (const target of pending) changed(target);
    }, 180);
  }
  function cleanup() {
    if (current !== app) return;
    current = root = null;
    preview?.stop();
    clearTimeout(resizeTimer);
    clearTimeout(hookTimer);
    for (const col of columns) clearTimeout(col.timer);
    for (const [name, handle] of hooks) Hooks.off(name, handle);
    window.removeEventListener("resize", resize);
    cache.clear();
  }

  class MusicManager extends foundry.applications.api.ApplicationV2 {
    static DEFAULT_OPTIONS = {
      id: "wbm-music-manager", classes: ["wbm-music"],
      window: { title: t("musicTitle"), icon: "fas fa-headphones", resizable: true, minimizable: true },
      position: position()
    };
    async _renderHTML() { return `<div class="mm-bar"></div><div class="mm-columns"></div>` + player(state.previewVolume); }
    _replaceHTML(html, content) {
      preview?.stop();
      root = content;
      content.innerHTML = html;
      bind();
    }
    _onPosition(p) {
      super._onPosition(p);
      if (this.minimized || !root) return;
      for (const key of ["Width", "Height", "Left", "Top"]) {
        const value = p[key.toLowerCase()];
        if (Number.isFinite(value)) state["window" + key] = Math.round(value);
      }
      save();
    }
    async close(options = {}) {
      const result = await super.close({ ...options, animate: false });
      cleanup();
      await settings.flush();
      return result;
    }
  }
  const app = current = new MusicManager();
  try {
    await app.render({ force: true });
    for (const type of Object.values(types)) {
      for (const verb of ["create", "update", "delete"]) {
        const name = verb + type;
        hooks.push([name, Hooks.on(name, onUpdate)]);
      }
    }
    hooks.push(["updateCompendium", Hooks.on("updateCompendium", onUpdate)]);
    window.addEventListener("resize", resize);
    return app;
  } catch (error) {
    cleanup();
    throw error;
  }
}
