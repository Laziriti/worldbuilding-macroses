import { t } from "../core/i18n.mjs";
import { id, musicTree, playlist, requireWrite, values } from "./music.mjs";
import { esc, label, origin } from "./music-view.mjs";

async function form(key, content, submit) {
  return foundry.applications.api.DialogV2.wait({
    window: { title: t("music" + key), icon: "fas fa-music", resizable: true },
    position: { width: 490 }, rejectClose: false,
    content: `<div class="wbm-music-form">${content}</div>`,
    buttons: [
      { action: "save", default: true, label: t("musicSave"), callback: (_, button) => submit(button.form) },
      { action: "cancel", label: t("cancel"), callback: () => false }
    ], close: () => false
  });
}

export async function createMusic(type, pack, target, defaults) {
  const sound = type === "sound";
  const key = type === "folder" ? "Folder" : sound ? "Sound" : "Playlist";
  const channels = Object.entries(CONFIG.Playlist.channels ?? { music: { label: t("musicSounds") } });
  const result = await form(key, `
    <label>${label("Name")}<input name="title" type="text" required autofocus></label>
    ${sound ? `<label>${label("File")}<file-picker name="path" type="audio"></file-picker></label>
      <label>${label("Channel")}<select name="channel">${channels.map(([value, channel]) =>
        `<option value="${esc(value)}" ${value === defaults.channel ? "selected" : ""}>${esc(game.i18n.localize(channel.label ?? value))}</option>`).join("")}</select></label>
      <label>${label("Volume")}<input name="volume" type="range" min="0" max="1" step="0.05" value="${defaults.volume}"></label>
      <label><input name="repeat" type="checkbox" ${defaults.repeat ? "checked" : ""}>${label("Repeat")}</label>` : ""}`, form => {
    const fields = form.elements;
    const name = fields.title.value.trim();
    if (!sound) return { name, folder: target };
    const volume = Number(fields.volume.value);
    return { name, path: form.querySelector("file-picker").value.trim(), channel: fields.channel.value,
      volume, repeat: fields.repeat.checked };
  });
  if (!result?.name) return;
  requireWrite(pack);
  if (sound) {
    if (!result.path) throw Error(t("musicFile"));
    const list = await playlist(pack, target);
    const { channel, volume, repeat } = result;
    requireWrite(pack);
    const created = await list.createEmbeddedDocuments("PlaylistSound", [{
      ...result, volume: foundry.audio?.AudioHelper?.inputToVolume?.(volume) ?? volume
    }]);
    if (!created?.length) throw Error(t("musicFailed"));
    Object.assign(defaults, { channel, volume, repeat });
  } else {
    const options = pack ? { pack: pack.collection } : {};
    if (type === "folder") await CONFIG.Folder.documentClass.create({ ...result, type: "Playlist" }, options);
    else await CONFIG.Playlist.documentClass.create(result, options);
  }
  return true;
}

export async function destination(ref, packs, load) {
  const choices = [];
  for (const pack of packs) {
    const { tree } = await load(pack);
    function visit(node, path) {
      if (ref.type === "sound") {
        for (const entry of node.lists) choices.push({ pack, target: id(entry), name: path + entry.name });
      } else {
        choices.push({ pack, target: node.doc ? id(node.doc) : null, name: path + (node.doc?.name ?? t("noFolder")) });
      }
      for (const child of node.children) visit(child, path + (node.doc ? node.doc.name + " › " : ""));
    }
    visit(tree, pack ? origin(pack)[1] + " › " + pack.title + " › " : "");
  }
  if (!choices.length) throw Error(t("musicNoDest"));
  return form(ref.pack ? "Import" : "Export", `<label>${label("Dest")}<select name="destination">
    ${choices.map((choice, index) => `<option value="${index}">${esc(choice.name)}</option>`).join("")}
    </select></label>`, form => choices[form.elements.destination.value]);
}

function subtree(node) {
  const lists = [], folders = [];
  function collect(branch) {
    branch.children.forEach(collect);
    lists.push(...branch.lists.map(id));
    folders.push(id(branch.doc));
  }
  collect(node);
  return { lists, folders };
}

export async function removeMusic({ type, doc, pack, listId, node }) {
  const confirmed = await foundry.applications.api.DialogV2.confirm({
    window: { title: t("musicDelete") }, rejectClose: false,
    content: `<p>${label("Confirm", { name: doc.name })}</p>${node ? `<p>${label("Recursive")}</p>` : ""}`,
    yes: { label: t("musicDelete") }, no: { label: t("cancel") }
  });
  if (!confirmed) return;
  requireWrite(pack);
  if (type === "folder") {
    const entries = pack ? await pack.getIndex({ fields: ["name", "folder"] }) : game.playlists;
    const foldersNow = pack ? values(pack.folders) : values(game.folders).filter(f => f.type === "Playlist" && !f.pack);
    function find(branch) {
      if (branch.doc && id(branch.doc) === id(doc)) return branch;
      for (const child of branch.children) {
        const match = find(child);
        if (match) return match;
      }
    }
    const latest = find(musicTree(foldersNow, values(entries)));
    const snapshot = subtree(node);
    if (!latest || JSON.stringify(snapshot) !== JSON.stringify(subtree(latest))) throw Error(t("musicChanged"));
    const { lists, folders } = snapshot;
    requireWrite(pack);
    const options = pack ? { pack: pack.collection } : {};
    if (lists.length) await CONFIG.Playlist.documentClass.deleteDocuments(lists, options);
    await CONFIG.Folder.documentClass.deleteDocuments(folders, options);
  } else if (type === "playlist") await (await playlist(pack, id(doc))).delete();
  else await (await playlist(pack, listId)).deleteEmbeddedDocuments("PlaylistSound", [id(doc)]);
  return true;
}
