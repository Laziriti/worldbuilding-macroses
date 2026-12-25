// World IDs in scene fields cannot be replaced with pack UUIDs.
const worldFields = new Map([
  ["actorId", "Actor"], ["entryId", "JournalEntry"], ["journal", "JournalEntry"],
  ["playlist", "Playlist"], ["sceneId", "Scene"], ["macroId", "Macro"], ["tableId", "RollTable"]
]);
const uuid = /^(Actor|Item|JournalEntry|Scene|Playlist|Macro|RollTable|Cards)\.([a-zA-Z0-9_-]+)(?=\.|#|$)/;
const inline = /(@UUID\[|data-uuid=["'])([^"'\]\s]+)/g;
const legacy = /@(Actor|Item|JournalEntry|Scene|Playlist|Macro|RollTable|Cards)\[([a-zA-Z0-9_-]+)\]/g;

// Traverse twice: collect edges without copying large sources, then patch a batch of clones.
function visit(object, link, write = false, parentKey = "", external) {
  for (const [key, value] of Object.entries(object)) {
    if (["_stats", "_id", "command", "script", "sourceId", "name", "img", "src"].includes(key)) continue;
    if (value && typeof value === "object") {
      visit(value, link, write, Array.isArray(value) ? key : "", external);
      continue;
    }
    if (!value || typeof value !== "string") continue;
    const type = worldFields.get(key) ?? (key === "itemId" ? "Item" : null);
    if (type && /^[\w-]+$/.test(value)) link(type + "." + value, true);
    const replace = (text, world = false) => {
      if (text.startsWith("Compendium.")) external?.(text.split("#")[0]);
      return text.replace(uuid, root => link(root, world) ?? root);
    };
    let result = replace(value, parentKey === "destinations" || key === "origin" || key === "destination");
    if (value.includes("@") || value.includes("data-uuid=")) {
      result = result.replace(inline, (_, start, text) => start + replace(text))
        .replace(legacy, (original, kind, id) => {
          const target = link(kind + "." + id, false);
          return target ? "@UUID[" + target + "]" : original;
        });
    }
    if (write && result !== value) object[key] = result;
  }
}

export function adventureLinks(data) {
  const links = new Set(), external = new Set();
  visit(data, key => { links.add(key); }, false, "", key => external.add(key));
  return { links, external };
}

export function prepareAdventure({ toCreate, toUpdate }) {
  // Existing world IDs affect prepareImport's partition, never the extraction scope.
  const groups = new Map(), index = new Map(), folders = [];
  let combats = 0;
  for (const type of new Set([...Object.keys(toCreate), ...Object.keys(toUpdate)])) {
    const data = [...(toCreate[type] ?? []), ...(toUpdate[type] ?? [])];
    if (type === "Folder") { folders.push(...data); continue; }
    if (type === "Combat") { combats += data.length; continue; }
    if (!data.length) continue;
    const rows = data.map(source => {
      const key = type + "." + source._id;
      if (!source._id || index.has(key)) throw new Error(key);
      const row = { type, key, source, links: new Set(), world: new Set() };
      index.set(key, row);
      visit(source, (target, world) => {
        row.links.add(target);
        if (world) row.world.add(target);
      });
      return row;
    });
    groups.set(type, rows);
  }
  return { groups, index, folders, combats };
}

export function planAdventure(model, types, mode, maxDepth) {
  types = new Set(types);
  const selected = new Set(), missing = new Set(), world = new Set();
  for (const type of types) for (const row of model.groups.get(type)) selected.add(row);
  // Set iteration includes additions. Cycles terminate as each row enters once.
  for (const row of selected) {
    for (const target of row.world) world.add(target);
    for (const key of row.links) {
      const other = model.index.get(key);
      if (!other || (mode === "only" && !selected.has(other))) missing.add(key);
      else if (mode === "full" && !types.has(other.type)) {
        types.add(other.type);
        for (const entry of model.groups.get(other.type)) selected.add(entry);
      } else selected.add(other);
    }
  }
  const groups = Map.groupBy(selected, row => row.type);
  const plans = [], adjusted = [];
  for (const [type, rows] of groups) {
    const folders = new Map(model.folders.filter(f => f.type === type).map(f => [f._id, f]));
    const needed = new Map();
    function include(id, chain = new Set()) {
      if (!id) return null;
      if (needed.has(id)) return needed.get(id);
      const folder = folders.get(id);
      if (!folder || chain.has(id)) { adjusted.push(type + "." + id); return null; }
      chain.add(id);
      let parent = include(folder.folder, chain);
      if (parent?.depth >= maxDepth) {
        adjusted.push(folder.name);
        parent = needed.get(parent.data.folder);
      }
      const entry = { data: { ...folder, folder: parent?.data._id ?? null }, depth: (parent?.depth ?? 0) + 1 };
      needed.set(id, entry);
      return entry;
    }
    if (types.has(type)) for (const id of folders.keys()) include(id);
    for (const row of rows) include(row.source.folder);
    plans.push({ type, rows, folders: needed });
  }
  return { plans, missing, world, adjusted, total: selected.size };
}

export function copyEntry(row, folders, targets) {
  const data = structuredClone(row.source);
  // Scene._onCreate can activate a scene and switch playlists.
  if (row.type === "Scene") data.active = false;
  if (data.folder && !folders.has(data.folder)) data.folder = null;
  visit(data, (key, world) => world ? undefined : targets.get(key), true);
  return data;
}
