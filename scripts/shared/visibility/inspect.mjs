import { collections } from "../roll-table/sources.mjs";

export const groups = ["JournalEntry", "Page", "Actor", "Item", "Scene", "Note", "Token",
  "Folder", "Pack", "RollTable", "Cards", "Macro", "Playlist"];

function path(folder) {
  const names = [];
  for (let f = folder; f; f = f.folder) names.unshift(f.name);
  return names.join(" / ");
}

function noteAccess(note, user, limited) {
  if (note.author?.id === user.id) return "author";
  const link = note.page ?? note.entry;
  if (link) return link.getUserLevel(user) >= limited ? "linked" : null;
  return note._source?.author === null || note.author?.isGM === false ? "unlinked" : null;
}

function tokenLabel(token, user, constants) {
  if (token.hidden) return;
  const modes = constants.TOKEN_DISPLAY_MODES;
  if (token.disposition === constants.TOKEN_DISPOSITIONS.SECRET && !token.testUserPermission(user, "OBSERVER")) return;
  const mode = token.displayName;
  if (mode === modes.ALWAYS) return "always";
  if (mode === modes.HOVER) return "hover";
  if (!token.actor?.testUserPermission(user, "OWNER")) return;
  if (mode === modes.OWNER) return "ownerName";
  if (mode === modes.OWNER_HOVER) return "ownerHover";
  if (mode === modes.CONTROL) return "control";
}

// Use the selected user's effective permissions. Client getters such as visible refer to the current GM.
export function inspectVisibility({ world, user, constants }) {
  const { LIMITED, OBSERVER, OWNER, INHERIT } = constants.DOCUMENT_OWNERSHIP_LEVELS;
  const rows = [], folders = new Set();
  const levelName = level => level >= OWNER ? "owner" : level >= OBSERVER ? "observer" : "limited";
  function add(group, name, access, source, context = "", reason = "", review = false, pageId) {
    rows.push({ group, name, access, source, context, reason, review, pageId });
  }
  function includeFolders(folder) {
    for (let f = folder; f && !folders.has(f); f = f.folder) folders.add(f);
    return path(folder);
  }
  function origin(doc) {
    const own = doc.ownership?.[user.id];
    if ((own ?? doc.ownership?.default) === INHERIT) return "inherited";
    return own == null ? "default" : "explicit";
  }
  for (const [type, field] of Object.entries(collections)) {
    if (type === "Scene") continue;
    for (const doc of world[field]?.contents ?? []) {
      const level = doc.getUserLevel(user);
      const listed = type === "JournalEntry" ? level >= OBSERVER
        : type === "Playlist" ? level >= OWNER || doc.playing : level >= LIMITED;
      if (listed) {
        const playing = type === "Playlist" && level < OWNER;
        add(type, doc.name, playing ? "playing" : levelName(level), doc, includeFolders(doc.folder),
          playing ? "" : origin(doc));
      } else if (type === "JournalEntry" && level === LIMITED) {
        add(type, doc.name, "limited", doc, "", "outside");
      }
      if (type !== "JournalEntry") continue;
      for (const page of doc.pages.contents) {
        const access = page.getUserLevel(user);
        if (access < LIMITED) continue;
        add("Page", page.name, levelName(access), doc, doc.name, listed ? origin(page) : "outside",
          !listed && access >= OBSERVER, page.id);
      }
    }
  }
  for (const pack of world.packs?.values() ?? []) {
    const level = pack.getUserLevel(user);
    if (level >= LIMITED) add("Pack", pack.title, levelName(level), null,
      level >= OBSERVER ? includeFolders(pack.folder) : "", level >= OBSERVER ? "role" : "outside");
  }
  for (const folder of folders) add("Folder", folder.name, "folder", null, path(folder.folder));

  for (const scene of world.scenes.contents) {
    const active = scene.active, viewed = user.active && user.viewedScene === scene.id;
    const nav = scene.navigation && scene.getUserLevel(user) >= LIMITED;
    if (!active && !viewed && !nav) continue;
    const name = scene.navName || scene.name;
    add("Scene", name, active ? "active" : viewed ? "viewed" : "nav", scene, "",
      scene.navName ? "alias" : "realName", !scene.navName);
    for (const note of scene.notes.contents) {
      const reason = noteAccess(note, user, LIMITED);
      if (reason) add("Note", note.label, note.global ? "global" : "conditional", scene, name, reason, note.global);
    }
    for (const token of scene.tokens.contents) {
      const mode = tokenLabel(token, user, constants);
      if (mode) add("Token", token.name, mode, scene, name, "conditional", mode === "always" || mode === "hover");
    }
  }
  return rows.sort((a, b) => groups.indexOf(a.group) - groups.indexOf(b.group)
    || a.context.localeCompare(b.context) || a.name.localeCompare(b.name));
}

export function filterVisibility(rows, { group, query, keywords, review }) {
  const words = keywords.toLowerCase().split(",").map(s => s.trim()).filter(Boolean);
  const term = query.trim().toLowerCase();
  return rows.flatMap(row => {
    if (group && row.group !== group) return [];
    if (!([row.name, row.context].join(" ").toLowerCase().includes(term))) return [];
    const keyword = words.find(word => row.name.toLowerCase().includes(word));
    return review && !row.review && !keyword ? [] : [{ ...row, keyword }];
  });
}
