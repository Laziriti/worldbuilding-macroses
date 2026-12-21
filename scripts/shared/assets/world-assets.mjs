import { t } from "../core/i18n.mjs";

export const collections = {
  Actor: "actors", Item: "items", Scene: "scenes", JournalEntry: "journal",
  Playlist: "playlists", RollTable: "tables", Macro: "macros", Cards: "cards"
};
export const msg = (key, data) => t("wtm_" + key, data);

export function decode(value) {
  try { return decodeURIComponent(value); } catch { return value; }
}

export function destination(value) {
  const path = decode(value).trim().replaceAll("\\", "/").replace(/^\/+|\/+$/g, "").replace(/\/+/g, "/");
  if (!path || /^(modules|worlds|systems)$/i.test(path) || /[<>:"|?*#%\x00-\x1f]/.test(path)
    || path.split("/").some(part => /^[. ]+$|[. ]$/.test(part))) throw Error(msg("invalid"));
  return path;
}

const types = {
  images: "jpg jpeg png gif webp svg bmp avif tif tiff",
  audio: "mp3 ogg oga wav flac m4a aac opus",
  videos: "mp4 webm mkv avi mov m4v",
  fonts: "woff woff2 ttf otf eot", documents: "pdf", other: "json glb gltf"
};
const extensions = new Map(Object.entries(types).flatMap(([type, list]) => list.split(" ").map(ext => [ext, type])));
const extension = path => path.split(/[?#]/)[0].match(/\.([a-z0-9]+)$/i)?.[1].toLowerCase();
const media = /^(img|image|icon|src|path|file|url|uri|thumb|thumbnail|foreground|background|poster|audio|video|sound|texture)$/i;

function normalize(raw, { origin, route }) {
  let source = raw.trim().replace(/&(?:amp|#38);/gi, "&");
  if (/^(https?:)?\/\//i.test(source)) {
    let url;
    try { url = new URL(source, origin); } catch { return; }
    if (url.username || url.password) return;
    if (url.origin !== origin) return { source: url.href, external: true, wildcard: false };
    source = url.pathname;
  }
  source = decode(source.split(/[?#]/)[0]).replaceAll("\\", "/").replace(/^\/+|^\.\/|\/+$/g, "").replace(/\/+/g, "/");
  const prefix = route?.replace(/^\/+|\/+$/g, "");
  if (prefix && source.startsWith(prefix + "/")) source = source.slice(prefix.length + 1);
  if (!source || /[:\x00-\x1f]|(^|\/)\.{1,2}(\/|$)/.test(source)) return;
  return { source, external: false, wildcard: source.includes("*") };
}

// Keep offsets so replacing one path cannot change a different URL containing it.
function* matches(value, field, scanText) {
  const raw = value.trim();
  if (media.test(field) && !/[<>\n]/.test(raw) && (extensions.has(extension(raw)) || /^(https?:)?\/\//i.test(raw) || raw.includes("*"))) {
    yield { raw, start: 0, end: value.length, kind: "exact" };
    return;
  }
  if (!scanText) return;
  const pattern = /\b(?:src|poster|data-src|data-image|data-background|href)\s*=\s*(["'])(.*?)\1|url\(\s*(['"]?)(.*?)\3\s*\)|\[[^\]]*]\(\s*([^\s)]+)[^)]*\)|(?:https?:\/\/|\/\/|(?:modules|worlds|systems|icons|ui|assets)\/)[^"'`\s<>()\[\]]+/gdi;
  for (const match of value.matchAll(pattern)) {
    const index = [2, 4, 5].find(i => match[i] !== undefined) ?? 0;
    const raw = index ? match[index] : match[0].replace(/[.,;]+$/, "");
    if (!extensions.has(extension(raw)) && !raw.includes("*") && index !== 4 && !(index === 2 && !/^href/i.test(match[0]))) continue;
    const start = match.indices[index][0];
    yield { raw, start, end: start + raw.length, kind: "text" };
  }
}

function category(type, embedded, field) {
  if (field.startsWith("prototypeToken.")) return "tokens";
  if (embedded === "sounds") return type === "Scene" ? "ambient" : "music";
  if (["tokens", "levels", "tiles", "items", "effects"].includes(embedded)) return embedded;
  if (type === "Actor" && field === "img") return "portraits";
  return { Scene: "scenes", Item: "items", JournalEntry: "journals", Macro: "macros",
    RollTable: "tables", Cards: "cards" }[type] ?? "other";
}

export function scanAssets(documents, settings, location) {
  const entries = new Map(), seen = new Set();
  function scan(doc, root, embedded) {
    if (seen.has(doc)) return;
    seen.add(doc);
    function walk(value, field, arrayRoot) {
      if (typeof value === "string") {
        for (const match of matches(value, field.split(".").at(-1), settings.scanText)) {
          const asset = normalize(match.raw, location);
          if (!asset) continue;
          if (!entries.has(asset.source)) entries.set(asset.source, { ...asset, refs: [] });
          entries.get(asset.source).refs.push({ ...match, doc, field, value, arrayRoot, rootName: root.name,
            category: category(root.documentName, embedded || field.split(".")[0], field) });
        }
      } else if (value && typeof value === "object") {
        if (Array.isArray(value)) arrayRoot ??= field;
        for (const [key, child] of Object.entries(value)) {
          if (safeKey(key)) walk(child, field + "." + key, arrayRoot);
        }
      }
    }
    for (const [key, value] of Object.entries(doc.toObject())) {
      if (!safeKey(key)) continue;
      const children = Array.isArray(value) && doc[key]?.contents;
      if (children?.length && children.every(child => child.parent === doc && child.update && child.toObject)) {
        for (const child of children) scan(child, root, key);
      } else walk(value, key);
    }
  }
  for (const doc of documents) scan(doc, doc);
  const included = [], excluded = [], already = [];
  const prefixes = settings.customExcludes.split(/\r?\n/).map(s => s.trim().replace(/^\/+|\/+$/g, "")).filter(Boolean);
  if (settings.excludeSystems) prefixes.push("systems");
  if (settings.excludeModules) prefixes.push("modules");
  if (settings.excludeCore) prefixes.push("icons", "ui");
  for (const entry of entries.values()) {
    const under = prefix => entry.source === prefix || entry.source.startsWith(prefix + "/");
    if (under(settings.destFolder)) already.push(entry);
    else {
      const reason = entry.external ? !settings.includeExternal && "external-disabled" : prefixes.find(under);
      if (reason) excluded.push({ source: entry.source, reason, references: entry.refs.length });
      else included.push(entry);
    }
  }
  return { included, excluded, already };
}

function safeKey(key) {
  return !key.includes(".") && !["_stats", "__proto__", "constructor", "prototype"].includes(key);
}

const latin = "a b v g d e yo zh z i y k l m n o p r s t u f kh ts ch sh sch - y - e yu ya i yi ye g u".split(" ");
const letters = Object.fromEntries([..."абвгдеёжзийклмнопрстуфхцчшщъыьэюяіїєґў"].map((letter, i) => [letter, latin[i]]));
function slug(value) {
  return String(value || "").replace(/[а-яёіїєґў]/gi, c => {
    const lower = c.toLowerCase(), s = letters[lower];
    return s === "-" ? "" : lower === c ? s : s[0].toUpperCase() + s.slice(1);
  }).normalize("NFKD").replace(/\p{M}/gu, "").replace(/[^\w.-]+/g, "_").replace(/^[_\.]+|[_\.]+$/g, "").slice(0, 120) || "unnamed";
}

const priority = ["tokens", "portraits", "levels", "scenes", "tiles", "items", "effects", "journals", "music", "ambient", "cards", "tables", "macros", "other"];
const clean = part => part.normalize("NFKC").replace(/[<>:"/\\|?*#%\x00-\x1f]/g, "_").replace(/^[. ]+|[. ]+$/g, "") || "unnamed";

export function targetPath(entry, { destFolder, structure, naming }) {
  const { source, external, wildcard } = entry;
  const url = external && new URL(source);
  const parts = (url ? decode(url.pathname) : source).split("/").filter(Boolean);
  let name = parts.pop() || "file";
  const ext = extension(name) || "bin";
  const ref = entry.refs.reduce((a, b) => priority.indexOf(a.category) <= priority.indexOf(b.category) ? a : b);
  const { category, doc, rootName } = ref;
  const type = extensions.get(ext) || "other";
  const folders = [destFolder, "assets"];
  if (structure === "preserve") {
    folders.push(...(url ? ["external", clean(url.hostname.replaceAll(".", "_"))] : ["source"]), ...parts.map(clean));
  } else if (wildcard) {
    const stem = name.replace(/\.[^.]+$/, "").replace(/[-_.*\s]+/g, "_").replace(/^_|_$/g, "");
    folders.push(structure === "standard" ? "images/tokens" : "images", "wildcards", slug(stem || parts.at(-1)));
  } else if (structure === "simple") {
    folders.push(external ? "external" : ["scenes", "levels", "tiles"].includes(category) ? category : type);
  } else {
    if (["music", "ambient"].includes(category)) folders.push("audio", category);
    else if (["scenes", "levels", "tiles"].includes(category)) folders.push(category);
    else if (category === "other") folders.push(["audio", "images"].includes(type) ? type + "/other" : type);
    else folders.push("images", category);
    if (["scenes", "levels", "tiles", "journals", "music", "ambient", "cards"].includes(category)) folders.push(slug(rootName));
  }
  if (!wildcard) {
    const prefix = category === "other" ? "asset" : category.replace(/s$/, "");
    name = naming === "entity" ? prefix + "_" + slug(doc.name || rootName) + "." + ext : clean(name);
  }
  return [...folders, name].join("/");
}

export function buildPlans(entries) {
  const groups = new Map();
  for (const { refs, target } of entries) {
    if (!target) continue;
    for (const ref of refs) {
      if (!groups.has(ref.doc)) groups.set(ref.doc, new Map());
      const fields = groups.get(ref.doc);
      if (!fields.has(ref.field)) fields.set(ref.field, []);
      fields.get(ref.field).push({ ...ref, target });
    }
  }
  const plans = [];
  for (const [doc, fields] of groups) {
    const source = doc.toObject(), updates = {}, counts = {}, rollback = [];
    for (const [field, refs] of fields) {
      const { arrayRoot, value } = refs[0];
      const parts = field.split(".");
      const leaf = parts.pop();
      const parent = parts.reduce((obj, key) => obj?.[key], source);
      if (parent?.[leaf] !== value) throw Error(msg("changed", { uuid: doc.uuid }));
      const key = arrayRoot || field;
      if (!Object.hasOwn(updates, key)) {
        updates[key] = key.split(".").reduce((obj, k) => obj[k], source);
        rollback.push({ updateKey: key, value: structuredClone(updates[key]) });
        counts[key] = 0;
      }
      let next = value;
      for (const { start, end, target, kind } of refs.sort((a, b) => b.start - a.start)) {
        const path = kind === "exact" ? target : target.split("/").map(s => encodeURIComponent(s).replaceAll("'", "%27").replaceAll("(", "%28").replaceAll(")", "%29")).join("/");
        next = next.slice(0, start) + path + next.slice(end);
      }
      if (arrayRoot) parent[leaf] = next;
      else updates[key] = next;
      counts[key] += refs.length;
    }
    plans.push({ doc, updates, counts, rollback });
  }
  return plans;
}
