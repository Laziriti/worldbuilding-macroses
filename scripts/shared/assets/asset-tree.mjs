import { t } from "../core/i18n.mjs";

export const msg = (key, data) => t("relink_" + key, data);
export const pause = () => new Promise(resolve => setTimeout(resolve, 0));
const format = "foundry-world-asset-relinker";

export function header(kind) {
  return { format, version: 1, kind, createdAt: new Date().toISOString(), worldId: game.world.id };
}

export async function readJSON(file, kind) {
  if (!file) throw Error(msg("chooseJSON"));
  let data;
  try {
    data = JSON.parse(await file.text());
  } catch (error) {
    throw Error(msg("parse", { error: error.message }));
  }
  if (data?.format !== format || data.version !== 1 || data.kind !== kind) {
    throw Error(msg(kind === "snapshot" ? "badSnapshot" : "badPlan"));
  }
  return data;
}

// Snapshot paths are already decoded. A literal %20 in a filename must survive import.
function valid(path) {
  return typeof path === "string" && !/^[a-z][a-z0-9+.-]*:|[\\\0]/i.test(path)
    && path.split("/").every(part => part && part !== "." && part !== "..");
}

export function canonicalPath(input) {
  const raw = String(input ?? "").trim().replaceAll("\\", "/").replace(/^(\.\/)+|\/+$/g, "");
  try {
    const parts = raw.split("/").map(decodeURIComponent);
    const path = parts.join("/");
    if (valid(path) && !parts.some(part => part.includes("/"))) return path;
  } catch {
    // Invalid percent encoding.
  }
  throw Error(msg("badPath", { path: raw }));
}

export function validateSnapshot(tree) {
  if (!valid(tree.root) || !Array.isArray(tree.files) || new Set(tree.files).size !== tree.files.length
    || tree.files.some(path => !valid(path) || !path.startsWith(tree.root + "/"))) {
    throw Error(msg("badSnapshot"));
  }
  return tree;
}

function encode(path) {
  return path.split("/").map(encodeURIComponent).join("/").replace(/[!'()*]/g,
    char => "%" + char.charCodeAt(0).toString(16).toUpperCase());
}

export async function scanTree(input, Picker) {
  if (!Picker?.browse) throw Error(msg("noPicker"));
  const root = canonicalPath(input);
  const directories = new Set([root]);
  const files = new Set();
  let count = 0;
  ui.notifications.info(msg("reading", { root: foundry.utils.escapeHTML(root) }));
  // Set iteration includes newly discovered children and ignores cycles.
  for (const directory of directories) {
    try {
      const listing = await Picker.browse("data", encode(directory));
      if (!Array.isArray(listing?.files) || !Array.isArray(listing.dirs)) throw Error(msg("listing"));
      for (const [entries, target] of [[listing.files, files], [listing.dirs, directories]]) {
        for (const raw of entries) {
          const path = canonicalPath(raw);
          if (!(path.startsWith(root + "/") || (target === directories && path === root))) {
            throw Error(msg("outside", { path }));
          }
          target.add(path);
        }
      }
    } catch (error) {
      throw Error(msg("readError", { directory, error: error.message ?? error }));
    }
    if (++count % 40 === 0) {
      ui.notifications.info(msg("progress", { count, files: files.size }));
      await pause();
    }
  }
  return { root, directories: [...directories].sort(), files: [...files].sort() };
}

const basename = path => path.slice(path.lastIndexOf("/") + 1);
const groups = files => Map.groupBy(files, basename);

export function duplicates(files) {
  return [...groups(files)].filter(([, paths]) => paths.length > 1).map(([name, paths]) => ({ name, paths }));
}

export function compareTrees(oldTree, newTree) {
  const oldNames = groups(oldTree.files);
  const newNames = groups(newTree.files);
  const result = {
    mapping: [], unchanged: [], missing: [], ambiguous: [],
    originalDuplicates: duplicates(oldTree.files), newDuplicates: duplicates(newTree.files)
  };
  for (const oldPath of oldTree.files) {
    const name = basename(oldPath);
    const originals = oldNames.get(name);
    const candidates = newNames.get(name) ?? [];
    if (originals.length > 1 || candidates.length > 1) {
      result.ambiguous.push({ oldPath, name, originals, candidates });
    } else if (!candidates.length) result.missing.push(oldPath);
    else if (oldPath === candidates[0]) result.unchanged.push(oldPath);
    else result.mapping.push({ from: oldPath, to: candidates[0] });
  }
  return result;
}

function html(path) {
  return path.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("'", "&#39;")
    .replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

// Match the longest complete path once, without reprocessing replacement text.
export function buildRewriter(mapping) {
  const trie = new Map();
  const conflicts = new Set();
  for (const { from, to } of mapping) {
    const target = encode(to);
    const variants = new Set([from, encode(from), from.split("/").map(encodeURIComponent).join("/"),
      encodeURI(from), from.replaceAll(" ", "%20")]);
    for (const variant of [...variants]) {
      variants.add(html(variant));
      const lower = variant.replace(/%[0-9A-F]{2}/g, code => code.toLowerCase());
      variants.add(lower);
      variants.add(html(lower));
    }
    for (const alias of variants) {
      let node = trie;
      for (const char of alias) {
        if (!node.has(char)) node.set(char, new Map());
        node = node.get(char);
      }
      if (node.target && node.target !== target) conflicts.add(alias);
      node.target = conflicts.has(alias) ? null : target;
    }
  }

  function rewrite(text) {
    if (!text || !trie.size) return text;
    const chars = Array.from(text);
    let result = "";
    let copied = 0;
    for (let i = 0; i < chars.length; i++) {
      if (i && !/[\s"'`(=\[>{,;]/u.test(chars[i - 1])) continue;
      let node = trie;
      let end, target;
      for (let j = i; j < chars.length; j++) {
        node = node.get(chars[j]);
        if (!node) break;
        if (node.target !== undefined && (j + 1 === chars.length || /[\s"'`(){}\[\],;<>?&#]/u.test(chars[j + 1]))) {
          end = j + 1;
          target = node.target;
        }
      }
      if (!target) continue;
      result += chars.slice(copied, i).join("") + target;
      copied = end;
      i = end - 1;
    }
    return copied ? result + chars.slice(copied).join("") : text;
  }
  return { rewrite, aliasConflicts: [...conflicts] };
}
