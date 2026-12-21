import { language, t } from "../core/i18n.mjs";

export function isSpell(item) {
  return item?.type === "spell" && item.visible !== false && !!item.uuid && Number.isInteger(item.system?.level);
}

export async function packSpells(pack) {
  if (!pack?.visible || pack.documentName !== "Item") return [];
  const index = await pack.getIndex({ fields: ["type", "folder", "system.level", "system.school"] });
  return Array.from(index.values(), entry => ({ ...entry, uuid: pack.getUuid(entry._id) })).filter(isSpell);
}

const folderId = item => item.folder?.id ?? item.folder;

export async function folderSpells(folder, world) {
  if (folder?.type !== "Item") return [];
  const pack = folder.pack && world.packs.get(folder.pack);
  if (folder.pack && !pack?.visible) return [];
  const ids = new Set([folder.id]);
  const folders = pack ? pack.folders : world.folders;
  for (const id of ids) {
    for (const child of folders.values()) {
      if (child.type === "Item" && folderId(child) === id) ids.add(child.id);
    }
  }
  const spells = pack ? await packSpells(pack) : Array.from(world.items.values()).filter(isSpell);
  return spells.filter(item => ids.has(folderId(item)));
}

const key = spell => spell.system.level + "|" + spell.name.trim().toLowerCase().replace(/\s+/g, " ");

export function uniqueMatches(spells) {
  const matches = new Map();
  for (const spell of spells) {
    const id = key(spell);
    matches.set(id, matches.has(id) ? null : spell);
  }
  return matches;
}

export function matchRow(original, matches) {
  const match = matches.get(key(original));
  return { original, match, use: !!match && match.uuid !== original.uuid };
}

export function selectedSpells(rows) {
  const selected = new Map();
  for (const row of rows) {
    const item = row.use ? row.manual ?? row.match : row.original;
    selected.set(item.uuid, item);
  }
  return [...selected.values()].sort((a, b) => a.system.level - b.system.level || a.name.localeCompare(b.name, language()));
}

export function levelLabel(level) {
  return level ? t("sb_level", { level }) : t("sb_cantrips");
}

export function bookData(name, spells, schools, escape) {
  // Escape Foundry enrichment syntax in user-provided text as well as HTML.
  const plain = text => escape(text).replace(/[@[\]{}]/g, c => "&#" + c.charCodeAt(0) + ";");
  let value = "<h2>" + plain(name) + "</h2><p>" + escape(t("sb_count", { count: spells.length })) + "</p>";
  for (const [level, group] of Map.groupBy(spells, spell => spell.system.level)) {
    value += "<h3>" + escape(levelLabel(level)) + "</h3><ul>";
    for (const spell of group) {
      const school = spell.system.school;
      const label = schools?.[school]?.label ?? school;
      value += `<li>@UUID[${escape(spell.uuid)}]{${plain(spell.name)}}`;
      if (label) value += " <em>(" + plain(label) + ")</em>";
      value += "</li>";
    }
    value += "</ul>";
  }
  return {
    name, type: "loot", img: "icons/sundries/books/book-red-exclamation.webp",
    system: {
      description: { value }, quantity: 1, weight: { value: 3, units: "lb" },
      price: { value: spells.length * 50, denomination: "gp" }, rarities: ["uncommon"]
    }
  };
}
