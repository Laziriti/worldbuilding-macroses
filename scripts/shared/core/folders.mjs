import { t } from "./i18n.mjs";

export function groupByFolder(documents) {
  const groups = new Map();
  for (const doc of documents) {
    const folder = doc.folder;
    const id = folder?.id ?? null;
    if (!groups.has(id)) {
      const path = [];
      for (let parent = folder; parent; parent = parent.folder) path.unshift(parent.name);
      groups.set(id, { folder, path: path.join(" / ") || t("noFolder"), documents: [] });
    }
    groups.get(id).documents.push(doc);
  }
  for (const group of groups.values()) {
    group.documents.sort((a, b) => a.name.localeCompare(b.name));
  }
  return [...groups.values()].sort((a, b) =>
    Number(!a.folder) - Number(!b.folder) || a.path.localeCompare(b.path));
}
