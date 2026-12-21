import { t } from "../core/i18n.mjs";
import { values, musicTree } from "./music.mjs";
import { esc, label, player } from "./music-view.mjs";

const order = (a, b) => (a.sort ?? 0) - (b.sort ?? 0);
const key = (name, data) => esc(t("sceneMusic" + name, data));

export function assignment(data, playlists) {
  if (!["Playlist", "PlaylistSound"].includes(data?.type)) return null;
  const match = /^Playlist\.([\w-]+)(?:\.PlaylistSound\.([\w-]+))?$/.exec(data.uuid ?? "");
  if (data.uuid && (!match || Boolean(match[2]) !== (data.type === "PlaylistSound"))) return null;
  const list = playlists.get(match?.[1] ?? data.playlistId);
  if (!list?.sounds.size) return null;
  const track = data.type === "PlaylistSound";
  const sound = track && list.sounds.get(match?.[2] ?? data.id);
  if (track && !sound) return null;
  return { playlist: list.id, playlistSound: sound?.id ?? null };
}

export function hasMusic(scene) {
  return Boolean(scene.playlist || scene.playlistSound || scene._source?.playlist || scene._source?.playlistSound);
}

function button(action, icon, title, attrs = "") {
  return `<button type="button" data-mm="${action}" title="${title}" aria-label="${title}" ${attrs}><i class="fa-solid fa-${icon}"></i></button>`;
}

function preview(list, sound) {
  return button("preview", "play", label("Preview"),
    `data-list="${esc(list.id)}" data-sound="${esc(sound.id)}" data-uuid="${esc(list.id)}:${esc(sound.id)}"`);
}

function playlist(list) {
  return `<details class="sm-list">
    <summary draggable="true" data-list="${esc(list.id)}" title="${key("Drag")}">
      <i class="fa-solid fa-list"></i> ${esc(list.name)} <i class="fa-solid fa-grip-vertical"></i>
    </summary>
    ${values(list.sounds).sort(order).map(sound => `
      <div draggable="true" class="sm-track" data-list="${esc(list.id)}" data-sound="${esc(sound.id)}">
        ${preview(list, sound)}<span>${esc(sound.name)}</span>
      </div>`).join("")}
  </details>`;
}

export function sceneCard(scene) {
  const list = game.playlists.get(scene.playlist?.id ?? scene.playlist);
  const sound = list?.sounds.get(scene.playlistSound?.id ?? scene.playlistSound);
  const missing = !list || (!sound && (scene.playlistSound || scene._source?.playlistSound));
  return `<article data-scene="${esc(scene.id)}" class="sm-card${scene.active ? " sm-active" : ""}">
    <div class="sm-row">
      <img loading="lazy" alt="" src="${esc(scene.thumb || scene.background?.src || "icons/svg/direction.svg")}">
      <div><strong>${esc(scene.name)}</strong>
        ${scene.active ? `<small>★ ${key("Active")}</small>` : ""}
        ${scene.isView ? `<small><i class="fa-solid fa-eye"></i> ${key("Viewed")}</small>` : ""}
      </div>
      ${button("config", "gear", key("Config"))}
    </div>
    <div class="sm-row sm-zone">${hasMusic(scene) ? `
      <i class="fa-solid fa-${sound ? "music" : "list"}"></i>
      <div><strong>${missing ? label("Missing") : esc(sound?.name ?? list.name)}</strong>
      ${missing ? "" : sound ? esc(list.name) : key("Whole", { count: list.sounds.size })}</div>
      ${sound ? preview(list, sound) : ""}
      ${button("unlink", "xmark", key("Unlink"))}` : key("Drop")}
    </div>
  </article>`;
}

function panel(scenes) {
  const type = scenes ? "Scene" : "Playlist";
  const docs = scenes ? values(game.scenes) : values(game.playlists).filter(p => p.sounds.size);
  const tree = musicTree(values(game.folders).filter(f => f.type === type && !f.pack), docs, order);
  function folder(node) {
    if (!node.count) return "";
    const children = node.children.map(folder).join("");
    if (!node.doc && !node.lists.length) return children;
    const group = `<details><summary><i class="fa-solid fa-folder"></i>
      ${esc(node.doc?.name ?? t("noFolder"))} (${node.doc ? node.count : node.lists.length})</summary>
      <div class="sm-items">${node.lists.map(scenes ? sceneCard : playlist).join("")}</div>
      ${node.doc ? children : ""}</details>`;
    return node.doc ? group : children + group;
  }
  const search = scenes ? key("Filter") : label("Search");
  return `<section class="${scenes ? "sm-scenes" : "sm-playlists"}">
    <div class="sm-row"><strong>${key(scenes ? "Scenes" : "Tracks")}</strong>
      ${scenes ? button("clear", "trash", key("Clear")) : ""}
    </div>
    <div class="sm-row">
      <input type="search" placeholder="${search}" aria-label="${search}" autocomplete="off">
      ${button("expand", "folder-open", label("Expand"))}
      ${button("collapse", "folder", label("Collapse"))}
    </div>
    <div class="sm-tree">${folder(tree) || label("Empty")}
      <p hidden>${label("NoMatches")}</p>
    </div>
  </section>`;
}

export function sceneMusicView() {
  return `<div class="sm-panels">${panel(false)}${panel(true)}</div>${player(0.5)}`;
}

export function filterTree(panel, query) {
  const q = query.trim().toLowerCase();
  const matches = el => el.textContent.toLowerCase().includes(q);
  for (const card of panel.querySelectorAll(".sm-card")) card.hidden = !matches(card.querySelector("strong"));
  for (const group of [...panel.querySelectorAll("details")].reverse()) {
    if (!q) {
      group.hidden = false;
      if (group.dataset.expanded != null) group.open = group.dataset.expanded === "true";
      delete group.dataset.expanded;
      for (const row of group.querySelectorAll(":scope > .sm-track")) row.hidden = false;
      continue;
    }
    group.dataset.expanded ??= String(group.open);
    const all = matches(group.firstElementChild);
    for (const row of group.querySelectorAll(":scope > .sm-track")) row.hidden = !all && !matches(row);
    if (all) for (const child of group.querySelectorAll("details, .sm-track, .sm-card")) {
      child.hidden = false;
      if (child.matches("details")) child.open = true;
    }
    group.hidden = !all && !group.querySelector(":is(details,.sm-track,.sm-card):not([hidden])");
    group.open = !group.hidden;
  }
  panel.querySelector("p").hidden = !q || Boolean(panel.querySelector("details:not([hidden])"));
}
