import { collections } from "../roll-table/sources.mjs";

const ids = {
  actorId: "Actor", entryId: "JournalEntry", journal: "JournalEntry", playlist: "Playlist",
  sceneId: "Scene", macroId: "Macro", tableId: "RollTable", itemId: "Item"
};
const skip = new Set(["_id", "_stats", "ownership", "sourceId", "name"]);
const unsafe = key => !key || key.includes(".") || key.startsWith("-=")
  || ["__proto__", "prototype", "constructor"].includes(key);
const quote = s => s.replace(/[.*+?^$()|[\]{}\\]/g, "\\$&");

function pathKey(path) {
  path = path.split(/[?#]/)[0].replace(/^\.?\//, "");
  try { return decodeURI(path); } catch { return path; }
}

function fileMatcher(path) {
  const key = pathKey(path);
  return (value, script) => {
    const matches = [];
    function check(raw, offset) {
      if (pathKey(raw) === key) matches.push([offset, raw.split(/[?#]/)[0].length]);
    }
    check(value, 0);
    if (!matches.length) {
      const pattern = script ? /(["'\x60])(.*?)\1/g : /\b(?:src|href|poster)\s*=\s*(["'])(.*?)\1/gi;
      for (const m of value.matchAll(pattern)) check(m[2], m.index + m[0].length - m[2].length - 1);
    }
    return matches;
  };
}

function documentMatcher(doc) {
  const { uuid, id, documentName: type, parent, pack } = doc;
  const world = !parent && !pack;
  const legacy = world ? "|@" + type + "\\[" + quote(id) + "\\]" : "";
  const pattern = new RegExp('(?:@(?:UUID|Embed)\\[|data-uuid\\s*=\\s*["\\x27])(' + quote(uuid)
    + ')(?=[.#\\s\\]"\\x27])' + legacy, "gi");
  const mention = new RegExp("(^|[^\\w-])" + quote(id) + "(?![\\w-])");
  return (value, script, key, obj) => {
    if (script) return value.includes(uuid) || mention.test(value) || (doc.name && value.includes(doc.name))
      ? [[0, 0]] : [];
    if (value === id && !pack) {
      if (world && ids[key] === type) return [[0, 0]];
      if (type === "JournalEntryPage" && ((key === "pageId" && obj.entryId === parent?.id)
        || (key === "journalEntryPage" && obj.journal === parent?.id))) return [[0, 0]];
      if (type === "PlaylistSound" && key === "playlistSound" && obj.playlist === parent?.id) return [[0, 0]];
    }
    if (value === uuid || value.startsWith(uuid + "#")) return [[0, uuid.length]];
    if (value.startsWith(uuid + ".")) return [[0, 0]];
    const matches = [];
    for (const m of value.matchAll(pattern)) {
      if (m[1] === uuid) {
        const pos = m.index + m[0].length - uuid.length;
        matches.push([pos, value[pos + uuid.length] === "." ? 0 : uuid.length]);
      } else if (m[0] === "@" + type + "[" + id + "]") matches.push([m.index, m[0].length, true]);
    }
    return matches;
  };
}

// A zero-length range denotes a relationship that cannot be retargeted by string substitution.
export async function findUses(world, target, progress = () => true) {
  const match = typeof target === "string" ? fileMatcher(target) : documentMatcher(target);
  const rows = [];
  let scanned = 0, errors = 0;
  function walk(obj, path, source, root, context, readonly, script) {
    for (const [key, value] of Object.entries(obj)) {
      if (skip.has(key) || !value) continue;
      const field = path ? path + "." + key : key;
      const code = script || /(?:script|command|code)$/i.test(key);
      const locked = readonly || unsafe(key) || code || key === "flags" || key === "delta";
      if (typeof value === "object") {
        const children = Array.isArray(value) ? source[key] : null;
        if (!path && typeof children?.get === "function" && "contents" in children) {
          for (const child of value) {
            const embedded = children.get(child._id);
            if (embedded?.uuid) walk(child, "", embedded, root, [...context, child.name || embedded.documentName], locked, code);
            else walk(child, field, source, root, context, true, code);
          }
        } else walk(value, field, source, root, context, locked || Array.isArray(value), code);
      } else if (typeof value === "string") {
        const ranges = match(value, code, key, obj);
        if (!ranges.length) continue;
        rows.push({ root, source, field, context: context.join(" › "), value, ranges, code,
          editable: !locked && ranges.every(([, length]) => length > 0) });
      }
    }
  }
  for (const name of Object.values(collections)) {
    for (const root of world[name]?.values() ?? []) {
      if (scanned++ % 50 === 0) {
        if (!progress(scanned - 1)) return null;
        await new Promise(resolve => setTimeout(resolve, 0));
      }
      try {
        walk(root.toObject(), "", root, root, [], false, false);
      } catch (error) {
        errors++;
        console.warn("Where Used", root.uuid, error);
      }
    }
  }
  return { rows, scanned, errors };
}

export async function replaceUses(rows, replacement, resolve, user) {
  let changed = 0;
  const grouped = Map.groupBy(rows.filter(row => row.editable), row => row.source.uuid);
  for (const [uuid, group] of grouped) {
    try {
      const doc = await resolve(uuid);
      if (!user.isGM || !doc?.canUserModify(user, "update")) continue;
      const raw = doc.toObject(), patch = {};
      for (const { field, value, ranges } of group) {
        if (field.split(".").reduce((o, k) => o?.[k], raw) !== value) continue;
        let next = value;
        for (const [start, length, legacy] of ranges.toReversed()) {
          next = next.slice(0, start) + (legacy ? "@UUID[" + replacement + "]" : replacement)
            + next.slice(start + length);
        }
        if (next !== value) patch[field] = next;
      }
      if (Object.keys(patch).length && await doc.update(patch)) changed += Object.keys(patch).length;
    } catch (error) {
      console.warn("Where Used", uuid, error);
    }
  }
  return { changed, skipped: rows.length - changed };
}
