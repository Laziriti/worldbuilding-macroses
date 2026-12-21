import { t } from "../../shared/core/i18n.mjs";
import {
  bookData, folderSpells, isSpell, levelLabel, matchRow, packSpells, selectedSpells, uniqueMatches
} from "../../shared/spellbook/spells.mjs";

const esc = value => foundry.utils.escapeHTML(String(value));
const label = (key, data) => esc(t("sb_" + key, data));
const warn = key => ui.notifications.warn(label(key));
const canEdit = actor => actor?.isOwner && !actor.pack && actor.canUserModify(game.user, "update");

function content(actor, world) {
  const name = actor ? label("named", actor) : label("book");
  const packs = game.packs.filter(pack => pack.visible && pack.documentName === "Item"
    && (!pack.index?.size || pack.index.some(item => !item.type || item.type === "spell")));
  return `<div class="wb-spellbook">
    <div class="sb-fields">
      <label>${label("name")}<input name="book" value="${name}"></label>
      <label>${label("target")}<select name="target">
        ${canEdit(actor) ? `<option value="actor">${label("actor", actor)}</option>` : ""}
        ${world ? `<option value="world">${label("world")}</option>` : ""}
      </select></label>
    </div>
    ${actor ? `<strong>${label("source", actor)}</strong>` : ""}
    <div class="sb-drop" data-add><i class="fas fa-folder-plus"></i> ${label("drop")}</div>
    <label>${label("pack")}<select name="pack">
      <option value="">${label("original")}</option>
      ${packs.map(p => `<option value="${esc(p.collection)}">${esc(p.metadata.label)} (${esc(p.collection)})</option>`).join("")}
    </select></label>
    <small data-hint hidden>${label("hint")}</small>
    <div class="sb-list"></div>
    <strong data-total aria-live="polite"></strong>
    <small data-warning hidden>${label("warning")}</small>
  </div>`;
}

function spellLink(spell) {
  return `<button type="button" class="sb-link" data-open="${esc(spell.uuid)}" title="${esc(spell.uuid)}">
    ${spell.img ? `<img src="${esc(spell.img)}" alt="">` : ""}<span>${esc(spell.name)}
    <small>${esc(levelLabel(spell.system.level))}</small></span></button>`;
}

function rowHtml({ original, manual, match, use }, index, mapping) {
  const candidate = manual ?? match;
  const same = candidate?.uuid === original.uuid;
  const status = same ? "same" : match === null ? "ambiguous" : "none";
  return `<div class="sb-row" data-row="${index}">
    ${spellLink(original)}
    ${candidate && !same ? `<input type="checkbox" aria-label="${esc(candidate.name)}" ${use ? "checked" : ""}>
      ${spellLink(candidate)}` : ""}
    <div class="sb-drop" data-replace>
      ${mapping && (!candidate || same) ? `<strong>${label(status)}</strong> ` : ""}${label("manual")}
    </div>
    ${manual ? `<button type="button" data-reset title="${label("reset")}"><i class="fas fa-undo"></i></button>` : ""}
    <button type="button" data-remove title="${label("remove")}"><i class="fas fa-xmark"></i></button>
  </div>`;
}

function bind(dialog, actor, Item) {
  const root = dialog.element.querySelector(".wb-spellbook");
  const list = root.querySelector(".sb-list");
  const pack = root.querySelector('[name="pack"]');
  const title = root.querySelector('[name="book"]');
  const target = root.querySelector('[name="target"]');
  const total = root.querySelector("[data-total]");
  let matches = new Map();
  let rows = Array.from(actor?.items ?? []).filter(isSpell).map(item => matchRow(item, matches));
  let busy = false;

  function summary() {
    const spells = selectedSpells(rows);
    total.textContent = t("sb_count", { count: spells.length }) + " · " + t("sb_price", { price: spells.length * 50 });
    root.querySelector("[data-warning]").hidden = target.value !== "world" || !spells.some(s => s.uuid.includes("Actor."));
  }

  function refresh() {
    root.querySelector("[data-hint]").hidden = !pack.value;
    list.innerHTML = rows.map((row, i) => rowHtml(row, i, !!pack.value)).join("");
    summary();
  }
  refresh();
  target.onchange = summary;
  list.onchange = event => {
    if (!event.target.matches("input")) return;
    rows[event.target.closest("[data-row]").dataset.row].use = event.target.checked;
    summary();
  };
  list.onclick = async event => {
    const button = event.target.closest("button");
    if (!button || busy) return;
    const i = button.closest("[data-row]").dataset.row;
    if (button.dataset.open) {
      try {
        const item = await fromUuid(button.dataset.open);
        await item.sheet.render({ force: true });
      } catch {
        warn("openFailed");
      }
      return;
    }
    if (button.hasAttribute("data-reset")) {
      const row = rows[i];
      row.manual = undefined;
      row.use = row.beforeManual;
    } else rows.splice(i, 1);
    refresh();
  };

  async function load(operation) {
    if (busy) return;
    busy = root.inert = true;
    total.textContent = t("sb_loading");
    try {
      await operation();
    } catch (error) {
      console.error("Spellbook", error);
      warn("invalid");
    } finally {
      busy = root.inert = false;
      refresh();
    }
  }

  pack.onchange = () => load(async () => {
    let spells = [];
    try {
      if (pack.value) {
        spells = await packSpells(game.packs.get(pack.value));
        if (!spells.length) warn("invalid");
      }
    } finally {
      matches = uniqueMatches(spells);
      rows = rows.map(row => {
        const next = matchRow(row.original, matches);
        return row.manual ? { ...row, match: next.match, beforeManual: next.use } : next;
      });
    }
  });

  root.ondragover = event => {
    event.preventDefault();
    event.target.closest(".sb-drop")?.classList.add("over");
  };
  root.ondragleave = event => event.target.closest(".sb-drop")?.classList.remove("over");
  root.ondrop = event => {
    event.preventDefault();
    event.stopPropagation();
    const zone = event.target.closest(".sb-drop");
    if (!zone) return;
    zone.classList.remove("over");
    const payload = event.dataTransfer.getData("text/plain");
    return load(async () => {
      const data = JSON.parse(payload);
      const doc = data.uuid ? await fromUuid(data.uuid) : game.folders.get(data.id);
      if (zone.hasAttribute("data-replace")) {
        if (doc?.documentName !== "Item" || !isSpell(doc)) return warn("invalid");
        const row = rows[zone.closest("[data-row]").dataset.row];
        if (!row.manual) row.beforeManual = row.use;
        row.manual = doc;
        row.use = true;
        return;
      }
      const spells = doc?.documentName === "Folder" ? await folderSpells(doc, game)
        : doc?.documentName === "Item" && isSpell(doc) ? [doc] : [];
      if (!spells.length) return warn("invalid");
      const known = new Set(rows.map(row => row.original.uuid));
      const added = spells.filter(item => !known.has(item.uuid));
      if (!added.length) return warn("duplicate");
      rows.push(...added.map(item => matchRow(item, matches)));
    });
  };

  return async () => {
    if (busy) return;
    const spells = selectedSpells(rows);
    if (!spells.length) return warn("empty");
    const embedded = target.value === "actor";
    if (embedded ? !canEdit(actor) : !Item.canUserCreate(game.user)) return warn("denied");
    const data = bookData(title.value.trim() || title.defaultValue, spells, CONFIG.DND5E?.spellSchools, esc);
    busy = root.inert = true;
    let book;
    try {
      book = embedded ? (await actor.createEmbeddedDocuments("Item", [data]))[0] : await Item.create(data);
    } catch (error) {
      console.error("Spellbook", error);
    }
    if (!book) {
      busy = root.inert = false;
      return ui.notifications.error(label("failed"));
    }
    await dialog.close();
    ui.notifications.info(label("done", book));
    if (!embedded) {
      try {
        await book.sheet.render({ force: true });
      } catch {
        warn("openFailed");
      }
    }
    return book;
  };
}

export async function createSpellbook({ token = globalThis.canvas?.tokens?.controlled?.[0] } = {}) {
  if (globalThis.game?.system?.id !== "dnd5e") {
    warn("system");
    return null;
  }
  const doc = token?.document ?? token;
  const base = game.actors.get(doc?.actorId ?? doc?.actor?.id) ?? doc?.actor;
  const actor = base?.testUserPermission(game.user, "OBSERVER") ? base : null;
  const Item = CONFIG.Item?.documentClass;
  const world = Item?.canUserCreate(game.user);
  if (!world && !canEdit(actor)) {
    warn("denied");
    return null;
  }
  let submit;
  const dialog = new foundry.applications.api.DialogV2({
    window: { title: t("sb_title"), icon: "fas fa-book-open", resizable: true },
    position: { width: Math.min(720, window.innerWidth - 24), top: 24 },
    modal: false, form: { closeOnSubmit: false }, content: content(actor, world),
    buttons: [
      { action: "create", label: label("create"), icon: "fas fa-book", default: true, callback: () => submit() },
      { action: "cancel", label: esc(t("close")), callback: () => dialog.close() }
    ]
  });
  dialog.addEventListener("render", () => { submit = bind(dialog, actor, Item); }, { once: true });
  await dialog.render({ force: true });
  return dialog;
}
