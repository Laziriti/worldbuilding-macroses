import { collections, scanAssets } from "../assets/world-assets.mjs";

const kinds = ["tokens", "tiles", "walls", "lights", "sounds", "notes", "drawings", "templates", "regions"];

export function countWords(text) {
  const plain = text
    .replace(/@\w+\[[^\]]*\](?:\{([^}]*)\})?/g, "$1")
    .replace(/\[\[.*?\]\]/g, " ");
  return plain.match(/[\p{L}\p{N}][\p{L}\p{M}\p{N}]*(?:[-’'][\p{L}\p{M}\p{N}]+)*/gu)?.length ?? 0;
}

export function journalText(html) {
  // Template contents stay inert, including images and other remote media.
  const template = document.createElement("template");
  template.innerHTML = html;
  const fragment = template.content;
  for (const node of fragment.querySelectorAll("script,style")) node.remove();
  for (const node of fragment.querySelectorAll("p,div,br,li,td,th,h1,h2,h3,h4,h5,h6,blockquote,section,hr")) {
    node.before(" ");
    node.after(" ");
  }
  return fragment.textContent;
}

export function summarizeWorld(world, extractText = journalText) {
  const documents = {}, objects = Object.fromEntries(kinds.map(key => [key, 0]));
  const journals = [], scenes = [];
  let pages = 0, words = 0;
  for (const key of Object.values(collections)) {
    const docs = world[key];
    documents[key] = docs?.size ?? docs?.length ?? 0;
  }
  for (const journal of world.journal) {
    let count = 0;
    for (const page of journal.pages) {
      pages++;
      if (page.type === "text" && page.text?.content) count += countWords(extractText(page.text.content));
    }
    words += count;
    journals.push({ name: journal.name, count });
  }
  for (const scene of world.scenes) {
    let count = 0;
    for (const key of kinds) {
      const n = scene[key]?.size ?? scene[key]?.length ?? 0;
      objects[key] += n;
      count += n;
    }
    scenes.push({ name: scene.name, count });
  }
  const top = rows => rows.sort((a, b) => b.count - a.count).slice(0, 5).filter(row => row.count);
  return { documents, objects, pages, words, journals: top(journals), scenes: top(scenes) };
}

export function worldFiles({ world, origin, route }) {
  const docs = Object.values(collections).flatMap(key => Array.from(world[key] ?? []));
  const { included, excluded } = scanAssets(docs, {
    scanText: true, customExcludes: "", includeExternal: false
  }, { origin, route: world.data?.options?.route });
  const files = [];
  let skipped = 0;
  for (const { source, wildcard } of included) {
    if (wildcard) {
      skipped++;
      continue;
    }
    files.push({ source, bytes: null, url: route(source.split("/").map(encodeURIComponent).join("/")) });
  }
  return { files, skipped, external: excluded.length };
}
