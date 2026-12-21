import { t } from "../core/i18n.mjs";
import { id, values, writable } from "./music.mjs";

export const esc = value => foundry.utils.escapeHTML(String(value ?? ""));
export const label = (name, data) => esc(t("music" + name, data));

export function origin(pack) {
  const { packageType, packageName } = pack.metadata;
  if (packageType === "world" || packageName === "world" || packageName === game.world.id)
    return [0, t("musicWorld") + " · " + game.world.title];
  if (packageType === "module") return [1, t("musicModule") + " · " + (game.modules.get(packageName)?.title ?? packageName)];
  if (packageType === "system") return [2, t("musicSystem") + " · " + game.system.title];
  return [3, packageName || t("musicPack")];
}

function button(action, icon, key, text = "", active = false) {
  return `<button type="button" data-mm="${action}" title="${label(key)}" aria-label="${label(key)}"
    class="${active ? "active" : ""}">${icon ? `<i class="fa-solid fa-${icon}"></i>` : ""}${text}</button>`;
}

export function toolbar(state) {
  const mode = (key, name) => `<span>${label(name)}
    ${button(key + "-move", "", "Move", label("Move"), state.modes[key] === "move")}
    ${button(key + "-copy", "", "Copy", label("Copy"), state.modes[key] === "copy")}</span>`;
  const size = (key, icon, value) => `<span><i class="fa-solid fa-${icon}"></i>
    ${button(key + "-", "minus", key)}${value}px${button(key + "+", "plus", key)}</span>`;
  return mode("folders", "Folders") + mode("playlists", "Lists") + mode("sounds", "Sounds")
    + size("Font", "font", state.fontSize) + size("Width", "arrows-left-right", state.maxColumnWidth)
    + button("add", "plus", "Column", label("Column"));
}

export function player(volume) {
  return `<div class="mm-player" hidden>
      ${button("pause", "pause", "Pause")}<strong></strong>
      <input type="range" class="seek" min="0" max="0" step="0.01" aria-label="${label("Seek")}">
      <output></output><i class="fa-solid fa-volume-high"></i>
      <input type="range" class="volume" min="0" max="1" step="0.01" value="${volume}" aria-label="${label("Volume")}">
      ${button("stop", "xmark", "Stop")}
    </div>`;
}

export function columnHeader(col, packs, removable) {
  const world = col.mode === "world";
  const groups = new Map();
  for (const pack of packs) {
    const [, name] = origin(pack);
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name).push(`<option value="${esc(pack.collection)}" ${col.packId === pack.collection ? "selected" : ""}>${esc(pack.title)}</option>`);
  }
  const options = [...groups].map(([group, entries]) => `<optgroup label="${esc(group)}">${entries.join("")}</optgroup>`);
  const pack = packs.find(p => p.collection === col.packId);
  return `<header>
    <div><strong>${world ? esc(game.world.title) : esc(pack?.title ?? t("musicPack"))}</strong>
      ${button("expand", "angles-down", "Expand")}${button("collapse", "angles-up", "Collapse")}
      ${button("refresh", "rotate", "Refresh")}${removable ? button("remove", "xmark", "Remove") : ""}</div>
    <div>${button("world", "globe", "World", label("World"), world)}
      ${button("compendium", "box-archive", "Pack", label("Pack"), !world)}</div>
    ${world ? "" : `<select aria-label="${label("Pack")}">${options.join("") || `<option>${label("NoPack")}</option>`}</select>
      ${pack ? `<small><i class="fas fa-${writable(pack) ? "lock-open" : "lock"}"></i> ${esc(origin(pack)[1])}</small>` : ""}`}
    <input type="search" placeholder="${label("Search")}" value="${esc(col.query)}">
  </header><div class="mm-tree"></div>
  <footer>${world || (pack && writable(pack)) ? button("folder", "folder-plus", "Folder", label("Folder"))
    + button("playlist", "plus", "Playlist", label("Playlist")) : label("Locked")}</footer>`;
}

export const types = { folder: "Folder", playlist: "Playlist", sound: "PlaylistSound" };

export function renderTree(col, pack, tree, docs, preview) {
  const query = col.query.trim().toLocaleLowerCase();
  const matches = doc => doc.name.toLocaleLowerCase().includes(query);
  const refs = [];
  const editable = writable(pack);
  function row(type, doc, { node, listId, count, open, content = "" } = {}) {
    const sound = type === "sound";
    const folder = type === "folder";
    const prefix = pack ? "Compendium." + pack.collection + "." : "";
    const uuid = doc.uuid || prefix + (sound ? "Playlist." + listId + "." : "") + types[type] + "." + id(doc);
    const index = refs.push({ type, doc, pack, node, listId, uuid }) - 1;
    const playing = !pack && doc.playing;
    const icon = folder ? (open ? "folder-open" : "folder") : "music";
    const color = /^#[a-f0-9]{6}$/i.test(doc.color) ? doc.color : "";
    const add = folder ? button("folder", "folder-plus", "Folder") + button("playlist", "plus", "Playlist")
      : sound ? "" : button("sound", "plus", "Sound");
    return `<div class="mm-item" data-index="${index}">
      <div draggable="true" class="mm-row ${playing ? "playing" : ""}" ${sound ? "" : 'data-mm="toggle"'}
        style="${color ? "border-left:3px solid " + color : ""}">
        ${sound ? button("preview", preview === uuid ? "stop" : "play", "Preview", "", preview === uuid)
          + (pack ? "" : button("broadcast", playing ? "stop" : "tower-broadcast", playing ? "Off" : "On"))
          : `<i class="fas fa-caret-${open ? "down" : "right"}"></i><i class="fas fa-${icon}"></i>`}
        <span title="${esc(sound ? doc.path : doc.name)}">${esc(doc.name)}</span>${count ?? ""}
        <div class="mm-actions">${pack ? button("import", "file-import", "Import") : button("export", "file-export", "Export")}
          ${editable ? add + button("duplicate", "copy", "Duplicate") + button("edit", "pen", "Edit") + button("delete", "trash", "Delete") : ""}
        </div>
      </div>${open ? `<div class="mm-nested">${content || label("Empty")}</div>` : ""}
    </div>`;
  }
  function list(entry, showAll) {
    const listId = id(entry);
    const doc = pack ? docs.get(listId) : entry;
    const open = !!query || col.open.has("playlist:" + listId);
    let content = "";
    if (open && doc) {
      const tracks = values(doc.sounds).filter(sound => showAll || matches(entry) || matches(sound));
      if (!tracks.length && !showAll && !matches(entry)) return "";
      const limit = col.limits.get(listId) ?? 50;
      content = tracks.slice(0, limit).map(sound => row("sound", sound, { listId })).join("");
      if (tracks.length > limit) content += button("more", "ellipsis", "More", label("More") + " (" + (tracks.length - limit) + ")");
    }
    return row("playlist", doc ?? entry, { count: doc?.sounds.size ?? "…", open, content });
  }
  function folder(node, showAll) {
    const open = !!query || col.open.has("folder:" + id(node.doc));
    const all = showAll || matches(node.doc);
    const content = open ? node.children.map(child => folder(child, all)).join("")
      + node.lists.map(entry => list(entry, all)).join("") : "";
    if (!all && !content) return "";
    return row("folder", node.doc, { node, open, content, count: node.count });
  }
  const lists = tree.lists.map(entry => list(entry, false)).join("");
  const html = tree.children.map(node => folder(node, false)).join("")
    + (lists ? `<small>${esc(t("noFolder"))}</small>${lists}` : "");
  return { refs, html: html || label(query ? "NoMatches" : "Empty") };
}
