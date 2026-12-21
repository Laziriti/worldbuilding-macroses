import { t } from "../../shared/core/i18n.mjs";
import { dispatchUsers, folderId, label, normalize, sceneTree, unfiled } from "../../shared/scene-dispatcher.mjs";

let current;

const escape = value => foundry.utils.escapeHTML(String(value ?? ""));
const html = (key, data) => escape(label(key, data));

function thumbnail(source) {
  if (!source) return "";
  try {
    const url = new URL(source, document.baseURI);
    if (["http:", "https:", "blob:"].includes(url.protocol)
      || /^data:image\/(png|jpe?g|gif|webp|avif);base64,/i.test(source)) {
      return `<img src="${escape(url.href)}" alt="" loading="lazy" decoding="async" draggable="false">`;
    }
  } catch { /* Use the placeholder. */ }
  return "";
}

function person(user) {
  const color = /^#(?:[\da-f]{3}|[\da-f]{6}|[\da-f]{8})$/i.test(user.color) ? user.color : "#888";
  return `<span class="dot" style="background:${color}"></span><span>${escape(user.name)}${user.isGM ? " · GM" : ""}</span>`;
}

function button(key, id) {
  const attrs = id ? `data-focus="${key}:${escape(id)}" title="${html(key + "Tip")}"` : "";
  return `<button type="button" data-command="${key}" ${attrs}>${html(key)}</button>`;
}

function shell() {
  return `<section class="wb-dispatch">
    <div class="tools">
      <input type="search" placeholder="${html("search")}" aria-label="${html("search")}" autocomplete="off">
      <label><input type="checkbox" data-gms> ${html("gms")}</label>
    </div>
    <div class="layout">
      <aside>
        <strong>${html("users")}</strong>
        <div class="tools">${button("select")}${button("clear")}</div>
        <small data-count></small>
        <div class="users"></div>
      </aside>
      <section>
        <div class="tools">${button("expand")}${button("collapse")}</div>
        <div class="scenes"></div>
      </section>
    </div>
    <small>${html("hint")}</small>
    <small role="status" aria-live="polite"></small>
  </section>`;
}

function renderScenes({ roots, occupants }, open, query) {
  function card(scene) {
    const here = scene.id === game.user.viewedScene;
    const chips = (occupants.get(scene.id) ?? []).map(user =>
      `<span class="chip" draggable="true" data-user="${escape(user.id)}" title="${html("chip")}">${person(user)}</span>`);
    return `<article data-scene="${escape(scene.id)}" class="${here ? "here" : ""}">
      <div class="thumb"><i class="fas fa-image" aria-hidden="true"></i>${thumbnail(scene.thumb)}</div>
      <strong>${escape(scene.name)}</strong>
      <div class="tools">
        ${scene.active ? `<small>${html("active")}</small>` : ""}
        ${here ? `<small>${html("here")}</small>` : ""}
      </div>
      <div class="tools">${chips.join("") || `<small>${html("noUsers")}</small>`}</div>
      <div class="tools actions">${["view", "selected", "all"].map(key => button(key, scene.id)).join("")}</div>
    </article>`;
  }
  function branch(node) {
    return `<details data-folder="${escape(node.id)}" ${query || open.has(node.id) ? "open" : ""}>
      <summary data-focus="folder:${escape(node.id)}"><strong>${escape(node.name)}</strong>
        <small>${html("scenes", { count: node.count })}${node.online ? " · " + html("online", { count: node.online }) : ""}</small>
      </summary>
      ${node.scenes.length ? `<div class="cards">${node.scenes.map(card).join("")}</div>` : ""}
      ${node.children.map(branch).join("")}
    </details>`;
  }
  return roots.map(branch).join("") || html(query ? "noResults" : "noScenes");
}

function replace(list, markup) {
  const { scrollTop, scrollLeft } = list;
  const focus = list.contains(document.activeElement) && document.activeElement.dataset.focus;
  list.innerHTML = markup;
  if (focus) [...list.querySelectorAll("[data-focus]")].find(el => el.dataset.focus === focus)?.focus({ preventScroll: true });
  list.scrollTop = scrollTop;
  list.scrollLeft = scrollLeft;
}

function initialFolders() {
  const open = new Set([unfiled]);
  for (const user of game.users) {
    if (!user.active || user.isGM) continue;
    let id = folderId(game.scenes.get(user.viewedScene)?.folder);
    while (id && !open.has(id)) {
      open.add(id);
      id = folderId(game.folders.get(id)?.folder);
    }
  }
  return open;
}

function report(error) {
  console.error("[Scene Dispatcher]", error);
  ui.notifications.error(html("error", { message: error.message ?? String(error) }));
}

export async function sceneDispatcher() {
  if (!game.user?.isGM) {
    ui.notifications.warn(label("gm"));
    return null;
  }
  const Dialog = globalThis.foundry?.applications?.api?.DialogV2;
  if (!Dialog || !game.scenes || !game.users || !game.folders || !game.world) {
    ui.notifications.error(label("missing"));
    return null;
  }
  if (current) {
    const app = await current;
    app?.bringToFront();
    return app;
  }
  current = Promise.resolve().then(() => openDispatcher(Dialog)).catch(error => {
    current = null;
    report(error);
    return null;
  });
  return current;
}

async function openDispatcher(Dialog) {
  const key = `scene-dispatcher-v14:${game.world.id}:${game.user.id}`;
  let prefs;
  try { prefs = JSON.parse(localStorage.getItem(key)); } catch { /* Optional storage. */ }
  const open = Array.isArray(prefs?.openFolders)
    ? new Set(prefs.openFolders.filter(id => typeof id === "string")) : initialFolders();
  let showGMs = prefs?.showGMs === true;
  function save() {
    try { localStorage.setItem(key, JSON.stringify({ openFolders: [...open], showGMs })); }
    catch { /* Private browsing can block storage. */ }
  }

  const app = new Dialog({
    id: "wb-scene-dispatcher", classes: ["wb-dispatch-dialog"],
    window: { title: label("title"), icon: "fas fa-map", resizable: true },
    position: { width: Math.min(1080, window.innerWidth - 32), height: Math.min(760, window.innerHeight - 32) },
    content: shell(),
    buttons: [{ action: "close", icon: "fas fa-times", label: t("close") }]
  });
  const { compare } = new Intl.Collator(game.i18n?.lang || "ru", { numeric: true, sensitivity: "base" });
  const selected = new Set();
  const players = () => [...game.users].filter(user => user.active && !user.isGM).map(user => user.id);
  let root, controller, timer, poll, lastUsers, lastScenes, lastError;
  let disposed = false, busy = false, drag = [], search = "", status = "";
  const find = selector => root.querySelector(selector);
  function notice(message) {
    status = message;
    if (root) find('[role="status"]').textContent = message;
  }

  function refresh() {
    if (disposed || !root || drag.length) return;
    try {
      const users = [...game.users].filter(u => u.active)
        .sort((a, b) => Number(a.isGM) - Number(b.isGM) || compare(a.name, b.name));
      const visible = users.filter(u => showGMs || !u.isGM);
      const ids = new Set(visible.map(u => u.id));
      for (const id of selected) if (!ids.has(id)) selected.delete(id);
      const rows = visible.map(user => `<label data-user="${escape(user.id)}" draggable="true" title="${html("drag")}">
        <input type="checkbox" data-focus="user:${escape(user.id)}" ${selected.has(user.id) ? "checked" : ""}>
        ${person(user)}
        <small>${escape(game.scenes.get(user.viewedScene)?.name ?? label("unknown"))}</small>
      </label>`).join("") || html(showGMs ? "noUsers" : "noPlayers");
      if (rows !== lastUsers) {
        replace(find(".users"), rows);
        lastUsers = rows;
      }
      const query = normalize(search);
      const tree = sceneTree({ folders: game.folders, scenes: game.scenes, users, query, compare });
      const cards = renderScenes(tree, open, query);
      if (cards !== lastScenes) {
        replace(find(".scenes"), cards);
        lastScenes = cards;
      }
      const online = users.filter(u => !u.isGM).length;
      const count = label("count", { selected: selected.size, online });
      if (find("[data-count]").textContent !== count) find("[data-count]").textContent = count;
      for (const input of root.querySelectorAll('input[type="checkbox"]')) input.disabled = busy;
      for (const btn of root.querySelectorAll("[data-command]")) {
        const cmd = btn.dataset.command;
        if (cmd === "expand" || cmd === "collapse") {
          btn.disabled = Boolean(query);
          btn.title = query ? label("auto") : "";
        } else {
          btn.disabled = busy || (cmd === "select" && !online) || (["selected", "clear"].includes(cmd) && !selected.size);
        }
      }
      lastError = null;
    } catch (error) {
      if (lastError !== String(error)) report(error);
      lastError = String(error);
    }
  }

  function schedule() {
    if (disposed || timer || drag.length) return;
    timer = setTimeout(() => { timer = null; refresh(); }, 100);
  }

  async function move(sceneId, ids, all = false) {
    if (busy || disposed) return;
    busy = true;
    notice("");
    refresh();
    try {
      await dispatchUsers({
        game, sceneId, ids, all, notice, closed: () => disposed,
        confirm: (scene, users) => Dialog.confirm({
          window: { title: label("confirm"), icon: "fas fa-users" },
          content: `<p>${html("send", { name: scene.name })}</p>
            <p style="overflow-wrap:anywhere">${users.map(user => escape(user.name)).join(", ")}</p>
            <p>${html("unchanged")}</p>`,
          rejectClose: false, modal: true
        })
      });
    } catch (error) {
      report(error);
    } finally {
      busy = false;
      refresh();
    }
  }

  function command(event) {
    const btn = event.target.closest("[data-command]");
    if (!btn || btn.disabled) return;
    const sceneId = btn.closest("[data-scene]")?.dataset.scene;
    switch (btn.dataset.command) {
      case "view": return move(sceneId, [game.user.id]);
      case "selected": return move(sceneId, [...selected]);
      case "all": return move(sceneId, players(), true);
      case "select":
        selected.clear();
        for (const id of players()) selected.add(id);
        break;
      case "clear": selected.clear(); break;
      case "expand":
        open.add(unfiled);
        for (const folder of game.folders) if (folder.type === "Scene") open.add(folder.id);
        save();
        break;
      case "collapse":
        open.clear();
        save();
        break;
    }
    refresh();
  }

  function clearDrag() {
    if (!drag.length) return;
    drag = [];
    root.querySelectorAll(".target").forEach(card => card.classList.remove("target"));
    schedule();
  }

  function bind() {
    controller?.abort();
    controller = new AbortController();
    drag = [];
    root = app.element.querySelector(".wb-dispatch");
    lastUsers = lastScenes = null;
    const { signal } = controller;
    const on = (name, handler, capture = false) => root.addEventListener(name, handler, { capture, signal });
    const input = find('input[type="search"]');
    input.value = search;
    find("[data-gms]").checked = showGMs;
    notice(status);
    on("click", command);
    on("input", event => {
      if (event.target !== input) return;
      search = input.value;
      schedule();
    });
    on("keydown", event => {
      if (event.target === input && event.key === "Enter") {
        event.preventDefault();
        event.stopPropagation();
      }
    });
    on("change", ({ target }) => {
      if (busy || target.type !== "checkbox") return;
      if (target.matches("[data-gms]")) {
        showGMs = target.checked;
        save();
      } else {
        const id = target.closest("[data-user]").dataset.user;
        if (target.checked) selected.add(id);
        else selected.delete(id);
      }
      refresh();
    });
    on("toggle", ({ target }) => {
      if (!target.matches?.("details[data-folder]") || normalize(search)) return;
      const id = target.dataset.folder;
      if (target.open === open.has(id)) return;
      if (target.open) open.add(id);
      else open.delete(id);
      lastScenes = null;
      save();
    }, true);
    on("error", ({ target }) => {
      if (target.matches?.(".thumb img")) target.hidden = true;
    }, true);
    on("contextmenu", event => {
      const card = event.target.closest("[data-scene]");
      if (!card) return;
      event.preventDefault();
      event.stopPropagation();
      void move(card.dataset.scene, players(), true);
    });
    on("dragstart", event => {
      const id = event.target.closest("[data-user]")?.dataset.user;
      if (!id || busy || !game.user.isGM || !game.users.get(id)?.active || !event.dataTransfer) {
        event.preventDefault();
        return;
      }
      drag = selected.has(id) ? [...selected] : [id];
      event.dataTransfer.effectAllowed = "move";
      event.dataTransfer.setData("application/x-foundry-scene-dispatcher", JSON.stringify(drag));
    });
    on("dragover", event => {
      const card = event.target.closest("[data-scene]");
      if (!card || !drag.length || busy) return;
      event.preventDefault();
      event.stopPropagation();
      event.dataTransfer.dropEffect = "move";
      card.classList.add("target");
    });
    on("dragleave", event => {
      const card = event.target.closest("[data-scene]");
      if (card && !(event.relatedTarget instanceof Node && card.contains(event.relatedTarget))) {
        card.classList.remove("target");
      }
    });
    on("drop", event => {
      const card = event.target.closest("[data-scene]");
      if (!card || !drag.length) return;
      event.preventDefault();
      event.stopPropagation();
      const ids = drag;
      clearDrag();
      void move(card.dataset.scene, ids);
    });
    document.addEventListener("dragend", clearDrag, { capture: true, signal });
    window.addEventListener("blur", clearDrag, { signal });
    refresh();
  }

  const hooks = [];
  function cleanup() {
    if (disposed) return;
    disposed = true;
    current = null;
    controller?.abort();
    clearTimeout(timer);
    clearInterval(poll);
    for (const [name, id] of hooks) Hooks.off(name, id);
    root = null;
    save();
  }

  app.addEventListener("close", cleanup, { once: true });
  app.addEventListener("render", () => {
    try { bind(); }
    catch (error) {
      cleanup();
      report(error);
      void app.close();
    }
  });
  try {
    for (const name of ["userActivity", "userConnected", "canvasReady", "canvasTearDown",
      "createUser", "updateUser", "deleteUser", "createScene", "updateScene", "deleteScene",
      "createFolder", "updateFolder", "deleteFolder"]) {
      hooks.push([name, Hooks.on(name, schedule)]);
    }
    poll = setInterval(schedule, 2000);
    await app.render({ force: true });
    return disposed ? null : app;
  } catch (error) {
    cleanup();
    throw error;
  }
}
