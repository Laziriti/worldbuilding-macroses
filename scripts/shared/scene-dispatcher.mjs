import { t } from "./core/i18n.mjs";

export const label = (key, data) => t("dispatch_" + key, data);
export const unfiled = "__unfiled__";
export const folderId = folder => typeof folder === "string" ? folder : folder?.id;
export const normalize = value => value.toLocaleLowerCase("ru").replaceAll("ё", "е").trim();

export function sceneTree({ folders, scenes, users, query, compare }) {
  const occupants = new Map();
  for (const user of users) {
    if (!user.viewedScene) continue;
    if (!occupants.has(user.viewedScene)) occupants.set(user.viewedScene, []);
    occupants.get(user.viewedScene).push(user);
  }

  const nodes = new Map();
  for (const folder of folders) {
    if (folder.type !== "Scene") continue;
    const { id, name, sort, sorting } = folder;
    nodes.set(id, { id, name, sort, sorting, parent: folderId(folder.folder), children: [], scenes: [] });
  }
  const roots = [];
  for (const node of nodes.values()) {
    const parent = nodes.get(node.parent);
    const seen = new Set([node]);
    let cursor = parent;
    while (cursor && !seen.has(cursor)) {
      seen.add(cursor);
      cursor = nodes.get(cursor.parent);
    }
    (parent && !cursor ? parent.children : roots).push(node);
  }
  const loose = { id: unfiled, name: label("unfiled"), children: [], scenes: [] };
  for (const scene of scenes) (nodes.get(folderId(scene.folder)) ?? loose).scenes.push(scene);

  const manual = (a, b) => (a.sort ?? 0) - (b.sort ?? 0) || compare(a.name, b.name);
  function filter(node, prefix) {
    const path = prefix + node.name + " / ";
    const order = node.sorting === "a" ? (a, b) => compare(a.name, b.name) : manual;
    node.children = node.children.sort(order).filter(child => filter(child, path));
    node.scenes = node.scenes.filter(scene => !query || normalize(path + scene.name).includes(query)).sort(order);
    node.count = node.scenes.length;
    node.online = node.scenes.reduce((n, scene) => n + (occupants.get(scene.id)?.length ?? 0), 0);
    for (const child of node.children) {
      node.count += child.count;
      node.online += child.online;
    }
    return node.count > 0;
  }
  return { roots: roots.sort(manual).concat(loose).filter(node => filter(node, "")), occupants };
}

export async function dispatchUsers({ game, sceneId, ids, all, confirm, closed, notice }) {
  function destination() {
    if (!game.user.isGM) throw Error(label("gm"));
    const scene = game.scenes.get(sceneId);
    if (!scene) throw Error(label("deleted"));
    return scene;
  }
  const eligible = list => list.map(id => game.users.get(id))
    .filter(user => user?.active && user.id && (!all || !user.isGM) && user.viewedScene !== sceneId);

  let scene = destination();
  let users = eligible([...new Set(ids)]);
  if (!users.length) return notice(label("none"));
  if (all || users.length > 1) {
    const approved = users.map(user => user.id);
    if (!await confirm(scene, users) || closed()) return;
    scene = destination();
    users = eligible(approved);
    if (!users.length) return notice(label("none"));
  }

  const remote = users.filter(user => user.id !== game.user.id);
  const local = remote.length !== users.length;
  if (remote.length && (typeof game.socket?.emit !== "function" || game.socket.connected === false)) {
    throw Error(label("offline"));
  }
  let count = 0;
  try {
    for (const user of remote) {
      game.socket.emit("pullToScene", scene.id, user.id);
      count++;
    }
    if (local) await scene.view();
  } catch (error) {
    if (count) notice(label("partial", { count }));
    throw error;
  }
  const name = scene.name;
  notice([count && label("sent", { count, name }), local && label("opened", { name })].filter(Boolean).join(" "));
}
