import { t } from "../core/i18n.mjs";

const contents = collection => collection?.contents ?? collection ?? [];
const source = texture => typeof texture === "string" ? texture : texture?.src;

export function readable(doc, user) {
  return Boolean(doc && user && (user.isGM || (doc.visible !== false && doc.testUserPermission?.(user, "OBSERVER"))));
}

function add(images, path, kind, name) {
  if (typeof path === "string" && path.trim()) images.push({ path, kind, name: name || t("clip_" + kind) });
}

function layers(images, doc, active = false) {
  const name = active ? doc.name + " ★" : doc.name;
  add(images, source(doc.background), "background", name);
  add(images, source(doc.foreground), "foreground", name);
}

export function contextImages(canvas, user) {
  const scene = [], selected = [];
  const current = canvas?.scene;
  if (!current || !user) return { scene, selected };
  const levels = contents(current.levels);
  const id = canvas.level?.id ?? canvas.level?._id;
  const active = id && levels.find(level => level.id === id);
  if (!levels.length) layers(scene, current);
  if (active) layers(scene, active, true);
  for (const level of levels) {
    if (level !== active && (user.isGM || level.visible !== false && !level.hidden)) layers(scene, level);
  }
  for (const { document: tile } of canvas.tiles?.controlled ?? []) {
    add(selected, tile?.texture?.src, "tile", tile?.id?.slice(0, 6));
  }
  for (const { document: token, actor } of canvas.tokens?.controlled ?? []) {
    const path = token?.texture?.src;
    add(selected, path, "token", token?.name);
    if (readable(actor, user) && actor.img !== path) add(selected, actor.img, "portrait", token?.name);
  }
  return { scene, selected };
}

function journalImages(page, user) {
  if (page.type === "image") return [page.src];
  if (page.type !== "text" || !page.text?.content) return [];
  const template = document.createElement("template");
  template.innerHTML = page.text.content;
  if (!user.isGM && !page.isOwner) {
    for (const secret of template.content.querySelectorAll(".secret:not(.revealed)")) secret.remove();
  }
  return [...template.content.querySelectorAll("img[src]")].map(img => img.getAttribute("src"));
}

export function documentImages(doc, user) {
  if (!readable(doc, user)) return [];
  const images = [];
  const put = (path, kind, name = doc.name) => add(images, path, kind, name);
  function numbered(paths, kind, name) {
    paths.forEach((path, i) => put(path, kind, paths.length > 1 ? `${name} (${i + 1})` : name));
  }
  function cardImages(card) {
    numbered((card.faces ?? []).map(face => face.img), "card", card.name);
    put(card.back?.img, "back", card.name);
  }
  switch (doc.documentName) {
    case "Actor":
      put(doc.img, "portrait");
      put(doc.prototypeToken?.texture?.src, "token");
      break;
    case "Scene":
      layers(images, doc);
      put(doc.thumb, "thumb");
      for (const level of contents(doc.levels)) {
        if (user.isGM || level.visible !== false && !level.hidden) layers(images, level);
      }
      break;
    case "JournalEntry":
    case "JournalEntryPage": {
      const pages = doc.documentName === "JournalEntry" ? contents(doc.pages) : [doc];
      for (const page of pages) {
        if (readable(page, user)) numbered(journalImages(page, user), page.type === "image" ? "image" : "html", page.name);
      }
      break;
    }
    case "Cards":
      put(doc.img, "deck");
      for (const card of contents(doc.cards)) cardImages(card);
      break;
    case "Card":
      cardImages(doc);
      break;
    case "RollTable":
      put(doc.img, "table");
      for (const result of contents(doc.results)) {
        if (!result.img?.includes("d20-black")) put(result.img, "result", result.name || result.text || result.id);
      }
      break;
    case "Macro": put(doc.img, "macro"); break;
    case "Item": put(doc.img, "item"); break;
    default: put(doc.img, "document");
  }
  const seen = new Set();
  return images.filter(({ path }) => !seen.has(path) && seen.add(path));
}
