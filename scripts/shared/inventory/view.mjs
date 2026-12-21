import { language, t } from "../core/i18n.mjs";
import { coins, key, parentId, quantity, rarities, tree, types, weight } from "./model.mjs";

export const esc = value => foundry.utils.escapeHTML(String(value));
export const label = (id, data) => esc(t("pi_" + id, data));
const number = value => Number(value || 0).toLocaleString(language(), { maximumFractionDigits: 2 });
const img = doc => `<img draggable="false" alt="" src="${esc(doc.img || "icons/svg/item-bag.svg")}">`;
const typeName = type => types.includes(type) ? label(type) : esc(type);
const button = (action, icon) => `<button type="button" data-do="${action}" title="${label(action)}" aria-label="${label(action)}"><i class="fa-solid fa-${icon}"></i></button>`;

export function options(entries, selected) {
  return entries.map(([value, name]) =>
    `<option value="${esc(value)}" ${value === selected ? "selected" : ""}>${esc(name)}</option>`).join("");
}

export function toolbar(cfg) {
  const select = (name, keys) => `<select name="${name}" title="${label(name)}">
    ${options(keys.map(k => [k, t("pi_" + k)]), cfg[name])}</select>`;
  return `<div class="wb-inventory"><div class="pi-tools">
    <select name="groupId" title="${label("group")}"></select>${button("manage", "users-gear")}
    <input name="search" type="search" placeholder="${label("search")}" value="${esc(cfg.search)}" autocomplete="off">
    ${button("clear", "xmark")}${select("type", ["all", ...types])}${select("sort", ["type", "name", "weight", "rarity"])}
    ${button("smaller","minus")}<span data-size></span>${button("larger","plus")}
    ${button("narrow","compress")}<input type="range" name="slider" min="220" max="900" step="10" title="${label("width")}">
    <input type="number" name="width" min="220" max="900" title="${label("width")}">${button("widen","expand")}
    ${button("fold","box")}${button("refresh","rotate")}<strong data-totals></strong>
    </div><div class="pi-columns"></div></div>`;
}

function renderLevel(view, cfg, actor, parent) {
  const rows = view.children.get(parent) ?? [];
  let html = "", category;
  for (const item of rows) {
    const bag = item.type === "container";
    const rarity = item.system?.rarity;
    const rank = rarities.indexOf(rarity);
    const count = quantity(item);
    const tip = [esc(item.name), typeName(item.type), rank >= 0 && label(rarity), "×" + number(count),
      "⚖ " + number(weight(item)), item.system?.equipped && label("equipped"), parent && label("inside")].filter(Boolean).join(" · ");
    const attrs = `type="button" draggable="true" data-item="${esc(item.id)}" data-rank="${rank}" title="${tip}"`;
    if (bag) {
      const folded = cfg.collapsed.has(key(actor) + "." + item.id) && !cfg.search && cfg.type === "all";
      html += `<button ${attrs} class="pi-bag" data-bag="${esc(item.id)}" aria-expanded="${!folded}">
        ${folded ? "▶" : "▼"} ${img(item)}<b>${esc(item.name)}</b> (${view.counts.get(item.id) ?? 0})</button>
        <div class="pi-inside" data-bag="${esc(item.id)}" ${folded ? "hidden" : ""}>
          ${renderLevel(view, cfg, actor, item.id) || label("empty")}</div>`;
    } else {
      if (cfg.sort === "type" && category !== item.type) {
        category = item.type;
        html += `<small>${typeName(category)} (${rows.filter(i => i.type === category).length})</small>`;
      }
      html += `<button ${attrs} class="pi-item ${count ? "" : "pi-zero"}">${img(item)}
        ${item.system?.equipped ? "<i class='fa-solid fa-shield'></i>" : ""}
        ${count !== 1 ? `<b>${number(count)}</b>` : ""}</button>`;
    }
  }
  return html;
}

export function columns(group, actors, cfg) {
  let total = 0, copper = 0;
  const html = [...actors.values()].map(actor => {
    const view = tree(actor, cfg);
    total += view.total;
    const currency = actor.system?.currency ?? {};
    const purse = coins.map((c, i) => {
      copper += (currency[c] || 0) * [1000, 100, 50, 10, 1][i];
      return currency[c] ? number(currency[c]) + " " + label(c) : "";
    }).filter(Boolean).join(" ") || "0 " + label("gp");
    const enc = actor.system?.attributes?.encumbrance;
    const max = enc?.max ?? enc?.capacity ?? 0;
    const pct = max ? Math.round(100 * enc.value / max) : 0;
    return `<section data-actor="${esc(key(actor))}">
      <header><button type="button" data-do="actor">${img(actor)}<b>${esc(actor.name)}</b></button>
      <button type="button" data-do="coins" title="${label("coinHint")}">🪙 ${purse}</button>
      <span class="${pct > 100 ? "pi-over" : pct > 66 ? "pi-heavy" : ""}" title="${pct}%">⚖ ${number(enc?.value)}/${number(max)}</span>
      <span>📦 ${view.shown === view.total ? "" : view.shown + "/"}${view.total}</span></header>
      <div class="pi-grid">${renderLevel(view, cfg, actor) || label("none")}</div></section>`;
  }).join("");
  return { html: html || `<p>${label(group ? "noMembers" : "choose")}</p>`,
    totals: `🪙 ${number(copper / 100)} ${label("gp")} · 📦 ${total}` };
}

export function menuItems(item) {
  const bag = item.type === "container";
  const actions = ["open", typeof item.system.equipped === "boolean" && (item.system.equipped ? "unequip" : "equip"),
    item.system.quantity !== undefined && "quantity", parentId(item) && "extract", "transfer", "duplicate", "delete"];
  return actions.filter(Boolean).map(action => {
    const suffix = bag && ["transfer", "duplicate", "delete"].includes(action) ? "Tree" : "";
    return `<button type="button" data-command="${action}">${label(action + suffix)}</button>`;
  }).join("");
}
