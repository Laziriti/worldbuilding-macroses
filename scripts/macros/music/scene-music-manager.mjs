import { t } from "../../shared/core/i18n.mjs";
import { values } from "../../shared/music/music.mjs";
import { esc } from "../../shared/music/music-view.mjs";
import { previewPlayer } from "../../shared/music/music-preview.mjs";
import { assignment, filterTree, hasMusic, sceneCard, sceneMusicView } from "../../shared/music/scene-music.mjs";

let current;

function report(error) {
  console.error("Scene music", error);
  ui.notifications.error(esc(error.message || t("musicFailed")));
}

function bind(root, Dialog) {
  const preview = previewPlayer(root, { report });
  const cards = new Map(Array.from(root.querySelectorAll(".sm-card"), card => [card.dataset.scene, card]));
  const active = root.querySelector(".sm-active") ?? root.querySelector(".sm-card");
  for (let folder = active?.closest("details"); folder; folder = folder.parentElement.closest("details")) {
    folder.open = true;
  }
  active?.scrollIntoView({ block: "nearest" });

  function refresh(scene) {
    const card = cards.get(scene.id);
    if (!card || !root.isConnected) return;
    card.insertAdjacentHTML("afterend", sceneCard(scene));
    const replacement = card.nextElementSibling;
    replacement.hidden = card.hidden;
    cards.set(scene.id, replacement);
    card.remove();
  }

  function check(scene) {
    if (!scene || game.scenes.get(scene.id) !== scene) throw Error(t("musicMissing"));
    if (!game.user.isGM || scene.canUserModify?.(game.user, "update") === false) throw Error(t("sceneMusicAccess"));
  }

  async function save(scene, change) {
    check(scene);
    await scene.update(change);
    refresh(scene);
    preview.mark();
  }

  async function clearAll() {
    const scenes = values(game.scenes).filter(hasMusic);
    if (!scenes.length) return ui.notifications.info(t("sceneMusicNone"));
    const confirmed = await Dialog.confirm({
      window: { title: t("sceneMusicClear"), icon: "fa-solid fa-trash" },
      content: `<p>${esc(t("sceneMusicConfirm", { count: scenes.length }))}</p>`,
      rejectClose: false
    });
    if (!confirmed) return;
    scenes.forEach(check);
    await game.scenes.documentClass.updateDocuments(scenes.map(scene => ({
      _id: scene.id, playlist: null, playlistSound: null
    })));
    scenes.forEach(refresh);
    preview.mark();
    ui.notifications.info(t("sceneMusicCleared", { count: scenes.length }));
  }

  async function click(button) {
    const action = button.dataset.mm;
    const scene = game.scenes.get(button.closest(".sm-card")?.dataset.scene);
    switch (action) {
      case "expand":
      case "collapse":
        for (const group of button.closest("section").querySelectorAll("details")) group.open = action === "expand";
        break;
      case "clear": return clearAll();
      case "config": return scene?.sheet?.render({ force: true });
      case "unlink": return save(scene, { playlist: null, playlistSound: null });
      case "pause": return preview.toggle();
      case "stop": return preview.stop();
      case "preview": {
        const { list, sound, uuid } = button.dataset;
        const doc = game.playlists.get(list)?.sounds.get(sound);
        if (!doc) throw Error(t("musicMissing"));
        const volume = foundry.audio?.AudioHelper?.volumeToInput?.(doc.volume) ?? doc.volume;
        return preview.start({ uuid, doc }, volume ?? 0.5);
      }
    }
  }

  root.onclick = event => {
    const button = event.target.closest("button[data-mm]");
    if (button) click(button).catch(report);
  };
  for (const input of root.querySelectorAll('input[type="search"]')) {
    input.oninput = () => filterTree(input.closest("section"), input.value);
    input.onkeydown = event => { if (event.key === "Enter") event.preventDefault(); };
  }
  root.ondragstart = event => {
    const source = event.target.closest("[draggable=true][data-list]");
    if (!source) return;
    const { list, sound } = source.dataset;
    const uuid = "Playlist." + list + (sound ? ".PlaylistSound." + sound : "");
    event.dataTransfer.setData("text/plain", JSON.stringify({
      type: sound ? "PlaylistSound" : "Playlist", playlistId: list, id: sound, uuid
    }));
    event.dataTransfer.effectAllowed = "copy";
  };
  root.ondragover = event => {
    const card = event.target.closest(".sm-card");
    if (!card) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
    card.classList.add("sm-over");
  };
  root.ondragleave = event => {
    const card = event.target.closest(".sm-card");
    if (card && !card.contains(event.relatedTarget)) card.classList.remove("sm-over");
  };
  root.ondrop = event => {
    const card = event.target.closest(".sm-card");
    if (!card) return;
    event.preventDefault();
    event.stopPropagation();
    card.classList.remove("sm-over");
    let data;
    try { data = JSON.parse(event.dataTransfer.getData("text/plain")); } catch { return; }
    const change = assignment(data, game.playlists);
    if (!change) return ui.notifications.warn(t("sceneMusicInvalid"));
    save(game.scenes.get(card.dataset.scene), change).catch(report);
  };
  return preview;
}

export async function sceneMusicManager() {
  if (!game.user?.isGM || !game.scenes || !game.playlists || !game.folders) {
    ui.notifications.warn(t("sceneMusicAccess"));
    return null;
  }
  if (current) await current.close();
  const Dialog = foundry.applications.api.DialogV2;
  let preview;
  class SceneMusicDialog extends Dialog {
    close(options = {}) {
      preview?.stop({ repaint: false });
      return super.close({ ...options, animate: false });
    }
  }
  const dialog = new SceneMusicDialog({
    id: "wbm-scene-music",
    window: { title: t("sceneMusicTitle"), icon: "fa-solid fa-music", resizable: true },
    position: { width: Math.min(1320, innerWidth - 40), height: Math.min(820, Math.floor(innerHeight * 0.8)) },
    content: "<div></div>",
    buttons: [{ action: "done", label: t("close"), icon: "fa-solid fa-check", default: true }]
  });
  dialog.addEventListener("render", () => {
    preview?.stop({ repaint: false });
    const root = dialog.element.querySelector(".dialog-content");
    root.innerHTML = sceneMusicView();
    preview = bind(root, Dialog);
  });
  dialog.addEventListener("close", () => {
    if (current === dialog) current = null;
  });
  await dialog.render({ force: true });
  current = dialog;
  return dialog;
}
