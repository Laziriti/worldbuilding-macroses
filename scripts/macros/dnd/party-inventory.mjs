import { t } from "../../shared/core/i18n.mjs";
import { branch, coins, key, members, parentId, place, quantity, removeItems, transferCoins, values } from "../../shared/inventory/model.mjs";
import { columns, esc, label, menuItems, options, toolbar } from "../../shared/inventory/view.mjs";

let active;
const clamp = (n, min, max) => Math.min(max, Math.max(min, Math.round(n)));
const open = doc => doc?.sheet?.render({ force: true });
const warn = id => ui.notifications.warn(label(id));

function settings(storage) {
  let saved;
  try { saved = JSON.parse(localStorage.getItem(storage)); } catch { /* Private browsing */ }
  return {
    groupId: saved?.groupId ?? "", search: String(saved?.search ?? ""),
    type: saved?.type ?? saved?.typeFilter ?? "all", sort: saved?.sort ?? saved?.sortBy ?? "type",
    cellSize: clamp(Number(saved?.cellSize) || 48, 28, 84),
    colWidth: clamp(Number(saved?.colWidth) || 340, 220, 900),
    collapsed: new Set(Array.isArray(saved?.collapsed) ? saved.collapsed : []),
    width: clamp(Number(saved?.width ?? saved?.winW) || Math.min(innerWidth * .92, 1600), 640, innerWidth),
    height: clamp(Number(saved?.height ?? saved?.winH) || Math.min(innerHeight * .88, 950), 420, innerHeight),
    left: saved?.left ?? saved?.winLeft, top: saved?.top ?? saved?.winTop
  };
}

function field(name, value, min = 0, max = Number.MAX_SAFE_INTEGER) {
  return `<label>${label(name)}<input type="number" name="${name}" required min="${min}" max="${max}" step="1" value="${Number(value)}"></label>`;
}

export async function partyInventory() {
  const Dialog = globalThis.foundry?.applications?.api?.DialogV2;
  if (!globalThis.game?.user?.isGM) { warn("gm"); return null; }
  if (game.system?.id !== "dnd5e" || !game.actors || !Dialog) { warn("system"); return null; }
  if (active) {
    active.bringToFront?.();
    await active.maximize?.();
    return active;
  }
  const storage = `pid-${game.world.id}-cfg-v10`;
  const cfg = settings(storage);
  const position = { width: cfg.width, height: cfg.height };
  if (Number.isFinite(cfg.left)) position.left = clamp(cfg.left, 0, innerWidth - cfg.width);
  if (Number.isFinite(cfg.top)) position.top = clamp(cfg.top, 0, innerHeight - cfg.height);
  const dialog = new Dialog({
    window: { title: t("pi_title"), icon: "fas fa-boxes-stacked", resizable: true, minimizable: true },
    position, content: toolbar(cfg),
    buttons: [{ action: "close", icon: "fas fa-times", label: t("pi_close") }]
  });
  const hooks = [];
  let root, actors, menu, timer, drag, busy = false, closed = false;
  const group = () => game.actors.get(cfg.groupId);
  const current = () => members(group(), game.actors, globalThis.fromUuidSync);
  const control = name => root.querySelector(`[name="${name}"]`);
  const actorOf = el => actors.get(el.closest("[data-actor]")?.dataset.actor);
  const bagId = el => el.closest("[data-bag]")?.dataset.bag ?? null;
  const itemOf = el => actorOf(el)?.items.get(el.dataset.item);

  function save() {
    const { width, height, left, top } = dialog.position ?? {};
    if (width > 0 && height >= 420) Object.assign(cfg, { width, height, left, top });
    try { localStorage.setItem(storage, JSON.stringify({ ...cfg, collapsed: [...cfg.collapsed] })); }
    catch (error) { console.warn("partyInventory", error); }
  }

  function resize() {
    root.style.setProperty("--pi-cell", cfg.cellSize + "px");
    root.style.setProperty("--pi-column", cfg.colWidth + "px");
    root.querySelector("[data-size]").textContent = cfg.cellSize;
    control("slider").value = control("width").value = cfg.colWidth;
  }

  function refresh() {
    if (closed || !root) return;
    if (busy || drag) return schedule();
    menu?.remove();
    const groups = values(game.actors).filter(a => a.type === "group").sort((a,b) => a.name.localeCompare(b.name));
    if (!groups.some(a => a.id === cfg.groupId)) cfg.groupId = "";
    control("groupId").innerHTML = options([["", t("pi_group")], ...groups.map(a => [a.id, a.name])], cfg.groupId);
    root.querySelector('[data-do="manage"]').disabled = !group();
    actors = current();
    const body = root.querySelector(".pi-columns");
    const scroll = new Map([...body.querySelectorAll(".pi-grid")].map(el => [el.parentElement.dataset.actor, el.scrollTop]));
    const left = body.scrollLeft;
    const { html, totals } = columns(group(), actors, cfg);
    root.querySelector("[data-totals]").innerHTML = totals;
    body.innerHTML = html;
    body.scrollLeft = left;
    for (const el of body.querySelectorAll(".pi-grid")) el.scrollTop = scroll.get(el.parentElement.dataset.actor) ?? 0;
    resize();
    save();
  }

  function schedule() {
    clearTimeout(timer);
    if (!closed) timer = setTimeout(refresh, 150);
  }

  async function run(task) {
    if (busy || closed || !game.user.isGM) return;
    busy = true;
    root.inert = true;
    try { await task(); }
    catch (error) {
      console.error("partyInventory", error);
      ui.notifications.error(esc(error.message ?? error));
    } finally {
      root.inert = busy = false;
      refresh();
    }
  }

  function check(actor, item) {
    if (closed || !game.user.isGM || !actor || current().get(key(actor)) !== actor ||
        (item && actor.items.get(item.id) !== item)) throw new Error(t("pi_invalid"));
  }

  async function prompt(actor, item, transfer, target, currency = false) {
    const others = [...actors.values()].filter(a => a !== actor);
    if (transfer && !others.length) { warn("recipient"); return; }
    const max = item && quantity(item);
    const split = transfer && item && item.type !== "container";
    if (split && !max) { warn("invalid"); return; }
    const select = transfer && !target ? `<label>${label("target")}<select name="recipient">
      ${options(others.map(a => [key(a), a.name]))}</select></label>` : "";
    const inputs = currency ? coins.map(c => {
      const have = actor.system.currency?.[c] ?? 0;
      return transfer ? field(c, 0, 0, have) : field(c, have);
    }).join("") : !transfer ? field("quantity", max) : split && max > 1 ? field("quantity", max, 1, max) : "";
    const result = await Dialog.prompt({
      rejectClose: false, window: { title: t(transfer ? "pi_transfer" : currency ? "pi_coins" : "pi_quantity") },
      content: `<div class="wb-pi-fields"><strong>${esc(actor.name)}${target ? " → " + esc(target.name) : ""}</strong>
        ${item ? esc(item.name) : ""}${select}${inputs}</div>`,
      ok: { label: t(transfer ? "pi_transfer" : "pi_save"), callback: (_, button) => Object.fromEntries(new FormData(button.form)) }
    });
    if (!result) return;
    check(actor, item);
    if (transfer) {
      target ??= actors.get(result.recipient);
      check(target);
    }
    if (currency) {
      const amounts = Object.fromEntries(coins.map(c => [c, Number(result[c])]));
      if (Object.values(amounts).some(n => !Number.isSafeInteger(n) || n < 0)) throw new Error(t("pi_invalid"));
      if (transfer) {
        if (Object.values(amounts).some(Boolean)) await transferCoins(actor, target, amounts);
      } else await actor.update({ "system.currency": { ...actor.system.currency, ...amounts } });
    } else if (transfer) return { target, amount: Number(result.quantity ?? max) };
    else {
      const amount = Number(result.quantity);
      if (!Number.isSafeInteger(amount) || amount < 0) throw new Error(t("pi_invalid"));
      await item.update({ "system.quantity": amount });
    }
  }

  async function move(actor, item, target, parent, shift) {
    check(actor, item);
    let amount = quantity(item);
    if (!target || (target !== actor && item.type !== "container" && amount > 1 && !shift)) {
      const result = await prompt(actor, item, true, target);
      if (!result) return;
      ({ target, amount } = result);
    }
    check(target);
    await place(item, target, { parent, amount });
  }

  async function command(action, actor, item) {
    check(actor, item);
    switch (action) {
      case "open": return open(item);
      case "equip": case "unequip": return item.update({ "system.equipped": action === "equip" });
      case "quantity": return prompt(actor, item, false);
      case "extract": return place(item, actor);
      case "transfer": return move(actor, item, null, null);
      case "duplicate": return place(item, actor, { parent: parentId(item), copy: true, duplicate: true });
      case "delete": {
        const items = branch(item);
        const confirmed = await Dialog.confirm({
          rejectClose: false, window: { title: t("pi_delete") },
          content: `<p>${label("confirm", { name: item.name, actor: actor.name, count: items.length - 1 })}</p>`,
          yes: { label: t("pi_delete") }, no: { label: t("pi_cancel"), default: true }
        });
        if (!confirmed) return;
        check(actor, item);
        const now = branch(item);
        if (now.length !== items.length || now.some(i => !items.includes(i))) throw new Error(t("pi_invalid"));
        return removeItems(actor, items);
      }
    }
  }

  function context(event) {
    const el = event.target.closest('[data-item],[data-do="coins"]');
    if (!el) return;
    event.preventDefault();
    const actor = actorOf(el);
    if (el.dataset.do === "coins") return run(() => prompt(actor, null, true, null, true));
    const item = itemOf(el);
    if (!item) return;
    menu?.remove();
    menu = document.createElement("div");
    menu.popover = "auto";
    menu.className = "wb-pi-menu";
    menu.innerHTML = menuItems(item);
    root.append(menu);
    menu.showPopover();
    menu.style.left = Math.max(0, Math.min(event.clientX, innerWidth - menu.offsetWidth)) + "px";
    menu.style.top = Math.max(0, Math.min(event.clientY, innerHeight - menu.offsetHeight)) + "px";
    menu.onclick = e => {
      const action = e.target.dataset.command;
      menu.remove();
      if (action) run(() => command(action, actor, item));
    };
  }

  function click(event) {
    const el = event.target.closest("button");
    if (!el) return;
    const actor = actorOf(el);
    switch (el.dataset.do) {
      case "actor": return open(actor);
      case "manage": return open(group());
      case "coins": return run(() => prompt(actor, null, false, null, true));
      case "clear": control("search").value = cfg.search = ""; control("type").value = cfg.type = "all"; break;
      case "smaller": cfg.cellSize = Math.max(28, cfg.cellSize - 4); break;
      case "larger": cfg.cellSize = Math.min(84, cfg.cellSize + 4); break;
      case "narrow": cfg.colWidth = Math.max(220, cfg.colWidth - 10); break;
      case "widen": cfg.colWidth = Math.min(900, cfg.colWidth + 10); break;
      case "refresh": break;
      case "fold": {
        const bags = [...root.querySelectorAll(".pi-bag")];
        const fold = bags.some(b => b.ariaExpanded === "true");
        for (const bag of bags) toggle(bag, fold);
        return;
      }
      default:
        if (el.matches(".pi-bag")) toggle(el, el.ariaExpanded === "true");
        else if (el.dataset.item && !event.detail) open(itemOf(el));
        return;
    }
    refresh();
  }

  function toggle(el, fold) {
    const id = key(actorOf(el)) + "." + el.dataset.item;
    cfg.collapsed[fold ? "add" : "delete"](id);
    el.ariaExpanded = String(!fold);
    el.firstChild.textContent = fold ? "▶ " : "▼ ";
    el.nextElementSibling.hidden = fold;
  }

  function bind() {
    dialog.element.classList.add("wb-inventory-dialog");
    root = dialog.element.querySelector(".wb-inventory");
    refresh();
    root.addEventListener("click", click);
    root.addEventListener("contextmenu", context);
    root.addEventListener("dblclick", e => {
      const el = e.target.closest("[data-item]");
      if (el) open(itemOf(el));
    });
    root.addEventListener("keydown", e => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f") {
        e.preventDefault();
        control("search").focus();
      } else if (e.key === "Enter" && e.target.matches("input")) {
        e.preventDefault();
        e.target.blur();
      }
    });
    root.addEventListener("change", ({ target }) => {
      if (["groupId", "type", "sort"].includes(target.name)) cfg[target.name] = target.value;
      else if (target.name === "width") cfg.colWidth = clamp(Number(target.value), 220, 900);
      else return;
      refresh();
    });
    root.addEventListener("input", ({ target }) => {
      if (target.name === "search") { cfg.search = target.value; schedule(); }
      if (target.name === "slider") { cfg.colWidth = Number(target.value); resize(); }
    });
    root.addEventListener("dragstart", e => {
      const el = e.target.closest("[data-item]");
      if (!el) return;
      drag = { actor: actorOf(el), item: itemOf(el) };
      e.dataTransfer.setData("text/plain", JSON.stringify({ type: "Item", uuid: drag.item.uuid }));
      e.dataTransfer.effectAllowed = "copyMove";
    });
    const clearDrop = () => root.querySelector(".pi-drop")?.classList.remove("pi-drop");
    root.addEventListener("dragend", () => { drag = null; clearDrop(); });
    root.addEventListener("dragleave", clearDrop);
    root.addEventListener("dragover", e => {
      const el = e.target.closest("[data-bag],.pi-grid");
      if (!el) return;
      e.preventDefault();
      clearDrop();
      el.classList.add("pi-drop");
      e.dataTransfer.dropEffect = drag ? "move" : "copy";
    });
    root.addEventListener("drop", e => {
      e.preventDefault();
      e.stopPropagation();
      clearDrop();
      const target = actorOf(e.target), parent = bagId(e.target), source = drag;
      drag = null;
      if (!target || !e.target.closest(".pi-grid")) return;
      if (source) return run(() => move(source.actor, source.item, target, parent, e.shiftKey));
      let data;
      try { data = JSON.parse(e.dataTransfer.getData("text/plain")); } catch { return; }
      if (data?.type !== "Item") return;
      run(async () => {
        const item = await Item.implementation.fromDropData(data);
        check(target);
        if (item) await place(item, target, { parent, copy: true });
      });
    });
    for (const name of ["createActor", "updateActor", "deleteActor", "createItem", "updateItem", "deleteItem"]) {
      hooks.push([name, Hooks.on(name, doc => {
        const actor = doc.actor ?? doc.parent ?? doc;
        if (actor.type === "group" || actors.has(key(actor))) schedule();
      })]);
    }
  }

  function cleanup() {
    closed = true;
    clearTimeout(timer);
    menu?.remove();
    for (const [name, id] of hooks) Hooks.off(name, id);
    save();
    if (active === dialog) active = null;
  }
  active = dialog;
  dialog.addEventListener("render", bind, { once: true });
  dialog.addEventListener("close", cleanup, { once: true });
  try { await dialog.render({ force: true }); }
  catch (error) { cleanup(); throw error; }
  return dialog;
}
