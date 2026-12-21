import { t } from "../../shared/core/i18n.mjs";
import { contextImages, documentImages, readable } from "../../shared/clipboard/clipboard-images.mjs";
import { copyImage, previewQueue } from "../../shared/clipboard/clipboard-preview.mjs";

function element(parent, tag, className, text) {
  const node = document.createElement(tag);
  node.className = className;
  if (text) node.textContent = text;
  if (tag === "button") node.type = "button";
  parent.append(node);
  return node;
}

function iconButton(parent, icon, key) {
  const button = element(parent, "button", "wb-clip-icon");
  button.title = t("clip_" + key);
  button.setAttribute("aria-label", button.title);
  element(button, "i", "fas fa-" + icon);
  return button;
}

function section(root, key, icon) {
  const block = element(root, "details", "");
  block.open = true;
  const header = element(block, "summary", "");
  element(header, "i", "fas fa-" + icon);
  element(header, "span", "", t("clip_" + key));
  const count = element(header, "small", "");
  const body = element(block, "div", "wb-clip-body");
  return { block, header, count, body };
}

function bind(dialog) {
  const root = dialog.element.querySelector(".wb-clip");
  const controller = new AbortController();
  const enqueue = previewQueue(controller.signal);
  const scene = section(root, "scene", "map");
  const selected = section(root, "selected", "vector-square");
  const drop = section(root, "drop", "hand-pointer");
  const zone = element(drop.body, "div", "wb-clip-zone", t("clip_drag"));
  element(zone, "small", "", t("clip_hint"));
  const groups = element(drop.body, "div", "wb-clip-groups");
  const status = element(root, "div", "wb-clip-status", t("clip_help"));
  status.setAttribute("role", "status");

  async function copy(path, button, asText) {
    button.disabled = true;
    status.textContent = t("clip_copying");
    try {
      if (asText) {
        await navigator.clipboard.writeText(path);
        status.textContent = t("clip_pathCopied");
      } else {
        status.textContent = t("clip_copied", await copyImage(path));
      }
    } catch (error) {
      console.warn("Image clipboard", error);
      status.textContent = t(asText ? "clip_pathError" : "clip_error");
    } finally {
      button.disabled = false;
    }
  }

  function grid(parent, images) {
    const list = element(parent, "div", "wb-clip-grid");
    for (const { path, kind, name } of images) {
      const card = element(list, "div", "wb-clip-card");
      const button = element(card, "button", "wb-clip-image");
      button.title = [t("clip_copy"), name, path].join("\n");
      button.onclick = () => copy(path, button, false);
      const img = element(button, "img", "");
      img.alt = "";
      const state = element(button, "i", "fas fa-spinner fa-spin");
      element(button, "span", "wb-clip-kind", t("clip_" + kind));
      element(button, "span", "wb-clip-name", name);
      const pathButton = iconButton(card, "link", "path");
      pathButton.onclick = () => copy(path, pathButton, true);
      enqueue(path, card, preview => {
        if (!preview) {
          state.className = "fas fa-triangle-exclamation";
          state.title = t("clip_previewError");
          return;
        }
        state.remove();
        img.src = preview.src;
        element(button, "span", "wb-clip-size", `${preview.width}×${preview.height}`);
      });
    }
  }

  function refresh(includeScene = true) {
    const images = contextImages(globalThis.canvas, game.user);
    if (includeScene) scene.block.hidden = !images.scene.length;
    for (const [part, items] of [[scene, images.scene], [selected, images.selected]]) {
      if (part === scene && !includeScene) continue;
      part.count.textContent = `(${items.length})`;
      part.body.replaceChildren();
      if (items.length) grid(part.body, items);
      else part.body.textContent = t("clip_empty");
    }
  }

  iconButton(selected.header, "rotate", "refresh").onclick = event => {
    event.preventDefault();
    refresh();
    status.textContent = t("clip_refreshed");
  };
  zone.ondragover = event => {
    event.preventDefault();
    zone.classList.add("over");
  };
  zone.ondragleave = () => zone.classList.remove("over");
  zone.ondrop = async event => {
    event.preventDefault();
    event.stopPropagation();
    zone.classList.remove("over");
    try {
      const { uuid } = JSON.parse(event.dataTransfer.getData("text/plain"));
      if (!uuid) throw Error("Missing UUID");
      const resolve = foundry.utils?.fromUuid ?? globalThis.fromUuid;
      const doc = await resolve(uuid);
      if (controller.signal.aborted) return;
      if (!readable(doc, game.user)) {
        status.textContent = t("clip_denied");
        return;
      }
      const images = documentImages(doc, game.user);
      status.textContent = images.length ? t("clip_found", { count: images.length }) : t("clip_none");
      if (!images.length) return;
      const group = element(groups, "div", "wb-clip-group");
      const header = element(group, "div", "wb-clip-heading");
      element(header, "strong", "", `${doc.name || t("clip_document")} (${images.length})`);
      iconButton(header, "times", "remove").onclick = () => group.remove();
      grid(group, images);
      group.scrollIntoView({ block: "nearest" });
    } catch (error) {
      status.textContent = t("clip_invalid");
      console.warn("Image drop", error);
    }
  };

  let timer;
  const hooks = ["controlTile", "controlToken"].map(name => [name, Hooks.on(name, () => {
    clearTimeout(timer);
    timer = setTimeout(() => refresh(false), 50);
  })]);
  hooks.push(["canvasReady", Hooks.on("canvasReady", () => refresh())]);
  dialog.addEventListener("close", () => {
    clearTimeout(timer);
    controller.abort();
    for (const [name, id] of hooks) Hooks.off(name, id);
  }, { once: true });
  refresh();
}

export async function imageClipboard() {
  const Dialog = globalThis.foundry?.applications?.api?.DialogV2;
  if (!globalThis.game?.world || !game.user || !Dialog || !globalThis.Hooks) {
    globalThis.ui?.notifications?.warn(t("clip_unavailable"));
    return null;
  }
  const dialog = new Dialog({
    window: { title: t("clip_title"), icon: "fas fa-clipboard" },
    position: { width: Math.min(520, window.innerWidth - 24), height: "auto" },
    content: '<div class="wb-clip"></div>',
    buttons: [{ action: "close", label: t("close"), icon: "fas fa-times" }]
  });
  dialog.addEventListener("render", () => bind(dialog), { once: true });
  await dialog.render({ force: true });
  return dialog;
}
