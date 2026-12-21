import { t } from "../core/i18n.mjs";

export const groups = {
  journals: ["JournalEntry", "journal", "📔"],
  scenes: ["Scene", "scenes", "🗺️"],
  actors: ["Actor", "actors", "🎭"],
  items: ["Item", "items", "🎒"],
  cards: ["Cards", "cards", "🃏"],
  rollTables: ["RollTable", "tables", "🎲"],
  playlists: ["Playlist", "playlists", "📻"],
  sceneTokens: ["Token", "tokens", "♟️", true],
  sceneTiles: ["Tile", "tiles", "🧩", true],
  sceneNotes: ["Note", "notes", "📌", true],
  ambientSounds: ["AmbientSound", "sounds", "🔊", true]
};

const categories = new Map(Object.entries(groups).map(([key, [type]]) => [type, key]));
categories.set("JournalEntryPage", "journals");
categories.set("Card", "cards");
categories.set("PlaylistSound", "playlists");

const children = {
  JournalEntry: ["pages", "JournalEntryPage"], Actor: ["items", "Item"],
  Cards: ["cards", "Card"], RollTable: ["results", "TableResult"],
  Playlist: ["sounds", "PlaylistSound"], Scene: ["levels"]
};
const values = list => list?.contents ?? list?.values?.() ?? [];
export const category = doc => categories.get(doc?.documentName);

export function expandDrop(doc, folders, selected) {
  const visited = new Set();
  function visit(entry) {
    if (!entry?.uuid || visited.has(entry.uuid)) return;
    visited.add(entry.uuid);
    if (entry.documentName === "Folder") {
      for (const child of entry.contents ?? []) visit(child);
      for (const folder of values(folders)) {
        if (folder.folder?.id === entry.id && folder.type === entry.type && folder.pack === entry.pack) visit(folder);
      }
    } else if (category(entry)) selected.set(entry.uuid, { doc: entry, folder: doc === entry ? "" : doc.name });
  }
  visit(doc);
}

export function buildQueue(world, config, dropped) {
  const queue = new Map();
  function add(doc) {
    if (doc?.uuid && category(doc)) queue.set(doc.uuid, doc);
  }
  if (config.processingMode !== "dropped") {
    for (const [key, [, collection, , embedded]] of Object.entries(groups)) {
      if (!config.entities[key]) continue;
      for (const parent of embedded ? values(world.scenes) : [world]) {
        for (const doc of values(parent[collection])) add(doc);
      }
    }
  }
  if (config.processingMode !== "types") for (const doc of dropped) add(doc);
  for (const [uuid, doc] of queue) {
    const parent = queue.get(doc.parent?.uuid);
    if (parent && children[parent.documentName]?.[1] === doc.documentName
      && (parent.documentName !== "Actor" || config.entities.actorItems)) queue.delete(uuid);
  }
  return [...queue.values()];
}

export function pathEditor({ options, operations, formats, path }, stats) {
  const excluded = options.exclusions.toLowerCase().split(",").map(s => s.trim()).filter(Boolean);
  const literal = path.from.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp((path.mode === "prefix" ? "^" : "") + literal,
    (path.caseSensitive ? "" : "i") + (path.mode === "all" ? "g" : ""));

  return (value, kind = "image") => {
    if (typeof value !== "string" || !value.trim()) return value;
    stats.references++;
    if (/^\s*(data|blob|javascript):/i.test(value)) {
      stats.ignoredSpecial++;
      return value;
    }
    if (options.ignoreOnline && /^\s*(https?:)?\/\//i.test(value)) {
      stats.skippedOnline++;
      return value;
    }
    if (excluded.some(part => value.toLowerCase().includes(part))) {
      stats.skippedExcluded++;
      return value;
    }
    const base = value.split(/[?#]/, 1)[0];
    const moved = operations.path && path.from ? base.replace(pattern, () => path.to) : base;
    let next = moved;
    if (operations.extension && kind && !/^(?:https?:)?\/\/[^/]+$/i.test(moved)) {
      next = moved.replace(/(?<=[^/\\])\.([^./\\]+)$/, (match, ext) =>
        ext.toLowerCase() === formats[kind] ? match : "." + formats[kind]);
    }
    if (next !== base) {
      stats.changedReferences++;
      if (moved !== base) stats.pathChanges++;
      if (next !== moved) stats.extensionChanges++;
    }
    return next + value.slice(base.length);
  };
}

export function rewriteHTML(html, edit, links) {
  const template = document.createElement("template");
  template.innerHTML = html;
  let changed = false;
  function attributes(selector, name, transform) {
    for (const node of template.content.querySelectorAll(selector)) {
      const current = node.getAttribute(name);
      if (!current) continue;
      const next = transform(current);
      if (current === next) continue;
      node.setAttribute(name, next);
      changed = true;
    }
  }
  attributes('img,input[type="image"]', "src", edit);
  attributes("video", "poster", edit);
  attributes("audio,audio source", "src", value => edit(value, "audio"));
  attributes("video,video source", "src", value => edit(value, null));
  if (links) attributes("a", "href", value => edit(value, null));
  attributes("img,picture source", "srcset", value =>
    value.replace(/(^|,\s*)(\s*)(data:\S+|[^\s,]+)/gi, (_, sep, space, url) => sep + space + edit(url)));
  attributes("[style]", "style", value => value.replace(/url\(\s*(["']?)(.*?)\1\s*\)/gi,
    (match, quote, url) => {
      const next = edit(url);
      return next === url ? match : 'url(' + quote + next + quote + ')';
    }));
  return changed ? template.innerHTML : html;
}

const levelFields = ["background.src", "foreground.src", "fog.src"];
const fields = {
  Scene: ["img", ...levelFields, "fogOverlay", "foreground"],
  Actor: ["img", "prototypeToken.texture.src"], Card: ["img", "back.img"],
  Token: ["texture.src"], Tile: ["texture.src"], Note: ["texture.src"],
  Playlist: [], AmbientSound: ["path"], PlaylistSound: ["path"], JournalEntryPage: ["src"]
};

function patch(doc, type, config, edit) {
  const raw = doc._source ?? doc.toObject?.() ?? doc;
  const data = {};
  const paths = type === "Scene" && config.options.sceneThumbs ? [...fields.Scene, "thumb"]
    : type === "level" ? levelFields : fields[type] ?? ["img"];
  for (const key of paths) {
    const value = key.split(".").reduce((obj, part) => obj?.[part], raw);
    const kind = key === "path" ? "audio" : key === "src" && raw.type !== "image" ? null : "image";
    const next = edit(value, kind);
    if (next !== value) data[key] = next;
  }
  if (type === "Card" && Array.isArray(raw.faces)) {
    const faces = raw.faces.map(face => {
      const img = edit(face.img);
      return img === face.img ? face : { ...face, img };
    });
    if (faces.some((face, i) => face !== raw.faces[i])) data.faces = faces;
  }
  if (type === "JournalEntryPage" && config.options.journalHTML && raw.type === "text" && raw.text?.content) {
    const html = rewriteHTML(raw.text.content, edit, config.operations.path);
    if (html !== raw.text.content) data["text.content"] = html;
  }
  return data;
}

export async function processQueue(queue, config) {
  const statistics = {};
  const errors = [];
  for (const doc of queue) {
    const stats = statistics[category(doc)] ??= {
      scanned: 0, updated: 0, unchanged: 0, errors: 0, references: 0, changedReferences: 0,
      extensionChanges: 0, pathChanges: 0, skippedOnline: 0, skippedExcluded: 0, ignoredSpecial: 0
    };
    stats.scanned++;
    try {
      const edit = pathEditor(config, stats);
      const data = patch(doc, doc.documentName, config, edit);
      const [collection, type] = children[doc.documentName] ?? [];
      const updates = [];
      let embeddedType = type;
      if (collection && (type !== "Item" || config.entities.actorItems)) {
        for (const child of values(doc[collection])) {
          const change = patch(child, type ?? "level", config, edit);
          if (!Object.keys(change).length) continue;
          embeddedType ??= child.documentName ?? child.constructor.documentName;
          updates.push({ _id: child.id, ...change });
        }
      }
      const own = Object.keys(data).length > 0;
      if (!own && !updates.length) {
        stats.unchanged++;
        continue;
      }
      if (!config.options.dryRun) {
        if (updates.length && !embeddedType) throw Error(t("paths_levelError"));
        if (own && !await doc.update(data)) throw Error(t("wtm_rejected"));
        if (updates.length) {
          const written = await doc.updateEmbeddedDocuments(embeddedType, updates);
          if (written?.length !== updates.length) throw Error(t("wtm_rejected"));
        }
      }
      stats.updated++;
    } catch (error) {
      stats.errors++;
      errors.push((doc.name || doc.uuid) + " — " + (error.message ?? error));
      console.error("rewriteMediaPaths", doc.uuid, error);
    }
  }
  return { dryRun: config.options.dryRun, statistics, errors };
}
