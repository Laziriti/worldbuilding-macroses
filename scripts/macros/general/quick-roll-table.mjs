import { t } from "../../shared/core/i18n.mjs";
import { collectDocuments, collections, supported, tableData, thumbnail } from "../../shared/roll-table/sources.mjs";

const escape = value => foundry.utils.escapeHTML(String(value));
const label = key => escape(t("qrt_" + key));
const typeLabel = doc => label(doc.documentName === "Folder" ? doc.type : doc.documentName);

function content() {
  const folders = game.folders.filter(f => f.type === "RollTable" && !f.pack);
  return `<div class="wb-qrt">
    <div class="qrt-drop"><i class="fas fa-folder-plus"></i>
      <strong>${label("drop")}</strong><small>${label("hint")}</small>
    </div>
    <div class="qrt-body" hidden>
      <div class="qrt-row"><strong>${label("sources")} (<span data-total></span>)</strong>
        <button type="button" data-clear>${label("clear")}</button></div>
      <div class="qrt-list" data-sources></div>
      <div class="qrt-grid">
        <label>${label("name")}<input name="tableName" type="text"></label>
        <label>${label("formula")}<input name="formula" type="text"></label>
        <label>${label("folder")}<select name="target">
          <option value="">${label("root")}</option>
          ${folders.map(f => `<option value="${escape(f.id)}">${escape(f.name)}</option>`).join("")}
        </select></label>
        <label>${label("sort")}<select name="order">
          <option value="original">${label("original")}</option>
          <option value="alpha">${label("alpha")}</option>
        </select></label>
        ${["nested", "replacement", "display", "open"].map(key =>
          `<label class="qrt-check"><input type="checkbox" name="${key}" ${key === "nested" ? "" : "checked"}>${label(key)}</label>`
        ).join("")}
      </div>
      <strong>${label("preview")} (<span data-count></span>)</strong>
      <div class="qrt-list" data-preview></div>
    </div>
  </div>`;
}

async function openSheet(doc) {
  try {
    await doc.sheet.render({ force: true });
  } catch {
    ui.notifications.warn(label("openFailed"));
  }
}

function bind(dialog, Table) {
  const root = dialog.element.querySelector(".wb-qrt");
  const field = key => root.querySelector(`[name="${key}"]`);
  const zone = root.querySelector(".qrt-drop");
  const list = root.querySelector("[data-sources]");
  const preview = root.querySelector("[data-preview]");
  const sources = [];
  let rows = [];
  let busy = false;

  function refresh() {
    root.querySelector(".qrt-body").hidden = !sources.length;
    root.querySelector("[data-total]").textContent = sources.length;
    list.innerHTML = sources.map((doc, i) => {
      const folder = doc.documentName === "Folder";
      const count = folder ? collectDocuments(game, [doc], field("nested").checked, false).length : null;
      return `<div class="qrt-row">
        <i class="fas ${folder ? "fa-folder" : "fa-file"}"></i>
        <span>${escape(doc.name)}</span><small>${typeLabel(doc)}${folder ? ` (${count})` : ""}</small>
        <button type="button" data-remove="${i}" aria-label="${escape(t("qrt_remove", { name: doc.name }))}">
          <i class="fas fa-times"></i></button></div>`;
    }).join("");
    field("tableName").placeholder = sources.length === 1
      ? t("qrt_single", { name: sources[0].name }) : t("qrt_multi", { count: sources.length });
    rows = collectDocuments(game, sources, field("nested").checked, field("order").value === "alpha");
    field("formula").placeholder = rows.length ? `1d${rows.length}` : "";
    root.querySelector("[data-count]").textContent = rows.length;
    preview.innerHTML = rows.map((doc, i) => `<button type="button" class="qrt-row" data-row="${i}">
      ${i + 1}<img loading="lazy" src="${escape(thumbnail(doc))}" alt="">
      <span>${escape(doc.name)}</span><small>${typeLabel(doc)}</small></button>`).join("") || label("empty");
    dialog.setPosition({ height: "auto" });
  }

  zone.ondragover = event => {
    event.preventDefault();
    zone.classList.add("over");
  };
  zone.ondragleave = () => zone.classList.remove("over");
  zone.ondrop = async event => {
    event.preventDefault();
    event.stopPropagation();
    zone.classList.remove("over");
    let doc;
    try {
      const { uuid, type, id } = JSON.parse(event.dataTransfer.getData("text/plain"));
      if (uuid) doc = await (foundry.utils.fromUuid ?? globalThis.fromUuid)(uuid);
      else if (type === "Folder") doc = game.folders.get(id);
      else if (Object.hasOwn(collections, type)) doc = game[collections[type]]?.get(id);
    } catch {
      return ui.notifications.warn(label("invalid"));
    }
    if (!supported(doc)) return ui.notifications.warn(label("invalid"));
    if (sources.some(s => s.uuid === doc.uuid)) return ui.notifications.warn(label("duplicate"));
    sources.push(doc);
    refresh();
  };
  root.querySelector("[data-clear]").onclick = () => {
    sources.length = 0;
    field("tableName").value = field("formula").value = "";
    refresh();
  };
  list.onclick = event => {
    const button = event.target.closest("[data-remove]");
    if (!button) return;
    sources.splice(Number(button.dataset.remove), 1);
    refresh();
  };
  preview.onclick = event => {
    const button = event.target.closest("[data-row]");
    if (button) return openSheet(rows[button.dataset.row]);
  };
  field("nested").onchange = field("order").onchange = refresh;

  return async draw => {
    if (busy) return;
    if (!Table.canUserCreate(game.user)) return ui.notifications.warn(label("denied"));
    refresh();
    if (!rows.length) return ui.notifications.warn(label("empty"));
    const folder = field("target").value || null;
    if (folder && game.folders.get(folder)?.type !== "RollTable") return ui.notifications.warn(label("missing"));
    const data = tableData(rows, {
      name: field("tableName").value.trim() || field("tableName").placeholder,
      formula: field("formula").value, folder,
      replacement: field("replacement").checked, displayRoll: field("display").checked,
      description: `<p>${label("sources")}</p><ul>${sources.map(doc =>
        `<li>${escape(doc.name)} (${typeLabel(doc)})</li>`).join("")}</ul>`
    });
    if (!foundry.dice.Roll.validate(data.formula)) return ui.notifications.warn(label("badFormula"));
    const open = field("open").checked;
    busy = true;
    let table;
    try {
      table = await Table.create(data);
    } catch (error) {
      console.error("Quick Roll Table", error);
    }
    if (!table) {
      busy = false;
      return ui.notifications.error(label("failed"));
    }
    ui.notifications.info(escape(t("qrt_done", { name: table.name, count: data.results.length })));
    await dialog.close();
    if (draw) {
      try {
        await table.draw();
      } catch {
        ui.notifications.warn(label("drawFailed"));
      }
    } else if (open) await openSheet(table);
    return table;
  };
}

export async function quickRollTable() {
  const Table = globalThis.CONFIG?.RollTable?.documentClass;
  if (!globalThis.game?.folders || !game.tables || !Table?.canUserCreate(game.user)) {
    ui.notifications.warn(label("denied"));
    return null;
  }
  let submit;
  const dialog = new foundry.applications.api.DialogV2({
    window: { title: t("qrt_title"), icon: "fas fa-table", resizable: true },
    position: { width: Math.min(560, window.innerWidth - 24), top: 24 },
    modal: false, form: { closeOnSubmit: false }, content: content(),
    buttons: [
      { action: "create", label: label("create"), icon: "fas fa-table", default: true, callback: () => submit(false) },
      { action: "draw", label: label("draw"), icon: "fas fa-dice", callback: () => submit(true) },
      { action: "cancel", label: escape(t("close")), callback: () => dialog.close() }
    ]
  });
  dialog.addEventListener("render", () => { submit = bind(dialog, Table); }, { once: true });
  await dialog.render({ force: true });
  return dialog;
}
