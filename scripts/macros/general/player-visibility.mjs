import { t } from "../../shared/core/i18n.mjs";
import { filterVisibility, groups, inspectVisibility } from "../../shared/visibility/inspect.mjs";
import { collections } from "../../shared/roll-table/sources.mjs";

const msg = (key, data) => t("pvi_" + key, data);
const esc = value => foundry.utils.escapeHTML(String(value));
const label = key => esc(msg(key));
const groupName = key => Object.hasOwn(collections, key) ? t("qrt_" + key) : msg(key);
const pageSize = 100;

function players() {
  return game.users.contents.filter(user => !user.isGM).sort((a, b) =>
    Number(b.active) - Number(a.active) || a.name.localeCompare(b.name));
}

function layout() {
  return `<div class="wb-pvi">
    <div class="pvi-bar">
      <label>${label("player")}<select name="player"></select></label>
      <label>${label("group")}<select name="group"></select></label>
      <button type="button" data-refresh><i class="fas fa-rotate"></i>${label("refresh")}</button>
    </div>
    <div class="pvi-filter">
      <input type="search" name="query" placeholder="${label("search")}">
      <label><input type="checkbox" name="review"> ${label("review")}</label>
    </div>
    <details><summary>${label("criteria")}</summary>
      <p>${label("rules")}</p>
      <label>${label("keywords")}<input type="text" name="keywords" value="${label("defaults")}"></label>
    </details>
    <div class="pvi-status" aria-live="polite"></div>
    <div class="pvi-list"></div>
    <small>${label("limits")}</small>
  </div>`;
}

function bind(dialog, userId) {
  const root = dialog.element.querySelector(".wb-pvi");
  const field = name => root.querySelector(`[name="${name}"]`);
  const list = root.querySelector(".pvi-list");
  const status = root.querySelector(".pvi-status");
  const player = field("player"), group = field("group");
  let rows = [], visible = [], offset = 0;

  function append() {
    list.querySelector("[data-more]")?.remove();
    const batch = visible.slice(offset, offset + pageSize);
    list.insertAdjacentHTML("beforeend", batch.map((row, i) => {
      const warning = row.review || row.keyword;
      const reason = [row.reason && label(row.reason), row.keyword && esc(msg("match", { word: row.keyword }))]
        .filter(Boolean).join(" · ");
      return `<div class="pvi-row ${warning ? "pvi-warning" : ""}">
        <span>${esc(groupName(row.group))}</span>
        <div><strong>${esc(row.name)}</strong><small>${esc(row.context)}</small></div>
        <div>${warning ? '<i class="fas fa-triangle-exclamation"></i> ' : ""}${label(row.access)}
          <small>${reason}</small></div>
        ${row.source ? `<button type="button" data-open="${offset + i}" title="${label("open")}" aria-label="${label("open")}">
          <i class="fas fa-arrow-up-right-from-square"></i></button>` : ""}
      </div>`;
    }).join(""));
    offset += batch.length;
    if (offset < visible.length) list.insertAdjacentHTML("beforeend",
      `<button type="button" data-more>${label("more")} (${visible.length - offset})</button>`);
  }

  function display() {
    visible = filterVisibility(rows, { query: field("query").value, group: group.value,
      review: field("review").checked, keywords: field("keywords").value });
    status.textContent = msg("status", { total: rows.length, count: visible.length,
      review: visible.filter(row => row.review || row.keyword).length });
    offset = 0;
    list.textContent = visible.length ? "" : msg("empty");
    list.scrollTop = 0;
    append();
  }

  function refresh(id) {
    const users = players();
    player.replaceChildren(...users.map(user => new Option(user.name + (user.active ? " ●" : ""), user.id)));
    const user = users.find(u => u.id === id) ?? users[0];
    rows = [];
    if (!game.user.isGM || !user) {
      list.replaceChildren();
      visible = [];
      status.textContent = msg("denied");
      return;
    }
    player.value = user.id;
    try {
      rows = inspectVisibility({ world: game, user, constants: CONST });
    } catch (error) {
      console.error("Player Visibility Inspector", error);
      list.replaceChildren();
      visible = [];
      status.textContent = msg("failed");
      return;
    }
    const previous = group.value;
    const counts = Map.groupBy(rows, r => r.group);
    group.replaceChildren(new Option(msg("all"), ""), ...groups.map(key =>
      new Option(groupName(key) + " · " + (counts.get(key)?.length ?? 0), key)));
    group.value = previous;
    display();
  }

  root.querySelector("[data-refresh]").onclick = () => refresh(player.value);
  player.onchange = () => refresh(player.value);
  group.onchange = field("review").onchange = field("keywords").oninput = field("query").oninput = display;
  root.onkeydown = event => {
    if (event.key === "Enter" && event.target.matches("input")) event.preventDefault();
  };
  list.onclick = async event => {
    const button = event.target.closest("button");
    if (!button || !game.user.isGM) return;
    if (button.hasAttribute("data-more")) return append();
    const { source, pageId } = visible[button.dataset.open];
    try {
      await source.sheet.render({ force: true, ...(pageId ? { pageId } : {}) });
    } catch { ui.notifications.warn(esc(t("qrt_openFailed"))); }
  };
  refresh(userId);
}

export async function playerVisibilityInspector({ userId } = {}) {
  if (!globalThis.game?.user?.isGM || !game.users || !game.scenes || !players().length) {
    ui.notifications.warn(label("denied"));
    return null;
  }
  const dialog = new foundry.applications.api.DialogV2({
    window: { title: msg("title"), icon: "fas fa-eye", resizable: true },
    position: { width: Math.min(780, innerWidth * .95) },
    modal: false, form: { closeOnSubmit: false }, content: layout(),
    buttons: [{ action: "cancel", label: esc(t("close")), callback: () => dialog.close() }]
  });
  dialog.addEventListener("render", () => bind(dialog, userId), { once: true });
  await dialog.render({ force: true });
  return dialog;
}
