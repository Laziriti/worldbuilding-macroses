export const collections = {
  Actor: "actors", Item: "items", JournalEntry: "journal", Scene: "scenes",
  RollTable: "tables", Cards: "cards", Playlist: "playlists", Macro: "macros"
};

export function supported(doc) {
  if (!doc?.uuid || doc.visible === false) return false;
  if (doc.documentName === "Folder") return !doc.pack && Object.hasOwn(collections, doc.type);
  return Object.hasOwn(collections, doc.documentName);
}

export function collectDocuments(world, sources, nested, alphabetical) {
  const documents = new Map();
  const visited = new Set();
  function add(doc) {
    if (!supported(doc)) return;
    if (doc.documentName !== "Folder") {
      documents.set(doc.uuid, doc);
      return;
    }
    if (visited.has(doc.uuid)) return;
    visited.add(doc.uuid);
    const contents = doc.contents?.length ? doc.contents :
      world[collections[doc.type]]?.filter(item => item.folder?.id === doc.id) ?? [];
    for (const item of contents) add(item);
    if (nested) {
      for (const child of world.folders) {
        if (child.type === doc.type && child.folder?.id === doc.id) add(child);
      }
    }
  }
  sources.forEach(add);
  const rows = [...documents.values()];
  if (alphabetical) rows.sort((a, b) => a.name.localeCompare(b.name, world.i18n?.lang));
  return rows;
}

export function thumbnail(doc) {
  return doc.img || doc.thumb || doc.prototypeToken?.texture?.src || "icons/svg/item-bag.svg";
}

export function tableData(documents, options) {
  return {
    ...options,
    formula: options.formula.trim() || `1d${documents.length}`,
    results: documents.map((doc, index) => ({
      type: "document", documentUuid: doc.uuid, name: doc.name, img: thumbnail(doc),
      weight: 1, range: [index + 1, index + 1], drawn: false
    }))
  };
}
