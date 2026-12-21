import { t } from "../../shared/core/i18n.mjs";
import { groupByFolder } from "../../shared/core/folders.mjs";
import { planSheetChanges, sheetInfo, writeSheets } from "../../shared/journals/sheets.mjs";
import { bindList, journalTools } from "../../shared/journals/journal-list.mjs";

let activeDialog;
let lastChange;
let busy = false;

function buildContent(groups) {
  const html = foundry.utils.escapeHTML;
  const tr = (key, data) => html(t(key, data));
  const labels = new Map();
  const choices = new Map();
  const used = new Set();
  const folders = groups.map(({ folder, path, documents }) => {
    const rows = documents.map(doc => {
      const { id, raw, sheets, defaultId } = sheetInfo(doc);
      for (const [key, config] of Object.entries(sheets)) {
        if (!labels.has(key)) labels.set(key, game.i18n.localize(config.label || key));
        if (config.canConfigure !== false) choices.set(key, key === defaultId ? t("defaultSheet", { label: labels.get(key) }) : labels.get(key));
      }
      const current = id ?? "_base";
      if (!id) labels.set(current, t("base"));
      used.add(current);
      const title = raw && raw !== id ? t("unavailable", { raw, current }) : current;
      return `<button type="button" class="journal-row" aria-pressed="false"
          data-id="${html(doc.id)}" data-value="${html(current)}">
        <i class="fa-regular fa-square"></i><span>${html(doc.name)}</span>
        <small>${tr("pages", { count: doc.pages.size })}</small><small title="${html(title)}">${html(labels.get(current))}</small>
      </button>`;
    }).join("");
    return `<details>
      <summary><input type="checkbox" aria-label="${tr("folder", { path })}">
        <i class="fas ${folder ? "fa-folder" : "fa-book-open"}"></i>
        <span>${html(path)}</span><small>${documents.length}</small>
      </summary>${rows}
    </details>`;
  }).join("");
  const options = entries => Array.from(entries, ([id, label]) =>
    `<option value="${html(id)}">${html(label)}</option>`).join("");
  const content = document.createElement("div");
  content.innerHTML = `<div class="wbm-journals">
    <div class="filters">
      <input type="search" placeholder="${tr("search")}" aria-label="${tr("search")}">
      <select class="filter" aria-label="${tr("current")}"><option value="">${tr("all")}</option>
        ${options([...used].map(id => [id, labels.get(id)]))}</select>
    </div>
    ${journalTools(lastChange)}
    <div class="journal-list">${folders}<p hidden>${tr("empty")}</p></div>
    <div class="destination">
      <select class="target" aria-label="${tr("target")}">
        <option value="">${tr("choose")}</option>
        <option value="_reset">${tr("reset")}</option>
        <optgroup label="${tr("available")}">${options(choices)}</optgroup>
      </select>
      <strong aria-live="polite"></strong>
    </div>
    <div class="breakdown"></div>
    <div class="hint">${tr("hint")}</div>
  </div>`;
  return { content, labels };
}

async function commit(dialog, selected, undo = false) {
  if (busy || (undo && !lastChange)) return;
  const target = dialog.element.querySelector(".target");
  if (!undo && !selected.size) return ui.notifications.warn(t("chooseJournals"));
  if (!undo && !target.value) return ui.notifications.warn(t("choose"));
  const changes = undo ? lastChange.changes : planSheetChanges(
    game.journal, selected, target.value === "_reset" ? "" : target.value
  );
  if (!changes.length) return ui.notifications.info(t("noChanges"));
  const label = undo ? lastChange.label : target.selectedOptions[0].textContent;
  const skipped = undo ? 0 : selected.size - changes.length;
  const question = undo ? t("undoQuestion", { label, time: lastChange.time })
    : t("question", { label });
  busy = true;
  try {
    const confirmed = await foundry.applications.api.DialogV2.confirm({
      window: { title: undo ? t("undoTitle") : t("confirmTitle") },
      modal: true,
      content: `<p>${foundry.utils.escapeHTML(question)}</p><p>${foundry.utils.escapeHTML(t("journals"))} <b>${changes.length}</b>.</p>
        ${skipped ? `<p>${foundry.utils.escapeHTML(t("skipped", { count: skipped }))}</p>` : ""}
        <p>${foundry.utils.escapeHTML(t("warning"))}</p>`,
      yes: { label: undo ? t("restore") : t("change") }, no: { label: t("cancel") }
    });
    if (!confirmed || !dialog.rendered) return;
    const done = await writeSheets(game.journal, changes);
    if (undo) {
      const restored = new Set(done.map(c => c.id));
      lastChange.changes = changes.filter(c => !restored.has(c.id));
      if (!lastChange.changes.length) lastChange = null;
    } else if (done.length) {
      lastChange = {
        label, time: new Date().toLocaleTimeString(),
        changes: done.map(({ id, before, after }) => ({ id, before: after, after: before }))
      };
    }
    const message = t(undo ? "restored" : "updated", { done: done.length, total: changes.length });
    if (done.length === changes.length) ui.notifications.info(message);
    else ui.notifications.warn(t("partial", { message }));
    if (!dialog.rendered || !done.length) return;
    if (!undo && done.length === changes.length) await dialog.close();
    else mount(dialog, selected);
  } catch (error) {
    console.error(t("title"), error);
    ui.notifications.error(t("error"));
  } finally {
    busy = false;
  }
}

function ownedGroups() {
  return groupByFolder(game.journal.contents.filter(doc => doc.isOwner));
}

function mount(dialog, previous = new Set()) {
  const groups = ownedGroups();
  const { content, labels } = buildContent(groups);
  const container = dialog.element.querySelector(".dialog-content");
  const old = container.querySelector(".wbm-journals");
  const root = content.firstElementChild;
  container.replaceChildren(root);
  const selected = bindList(root, groups, labels, previous);
  dialog.selection = selected;
  root.querySelector(".undo").onclick = () => commit(dialog, selected, true);
  if (old) {
    for (const selector of ["input[type=search]", ".filter", ".target"]) {
      const field = root.querySelector(selector);
      field.value = old.querySelector(selector).value;
      if (field.selectedIndex === -1) field.selectedIndex = 0;
    }
    root.querySelector(".filter").dispatchEvent(new Event("change"));
  }
}

export async function changeJournalSheets() {
  if (activeDialog) {
    activeDialog.bringToFront();
    return activeDialog;
  }
  if (busy) return;
  if (!game.journal.contents.some(doc => doc.isOwner)) {
    ui.notifications.warn(t("noJournals"));
    return;
  }
  if (!Object.values(CONFIG.JournalEntry.sheetClasses).some(sheets => Object.keys(sheets).length)) {
    ui.notifications.error(t("noSheets"));
    return;
  }
  const dialog = new foundry.applications.api.DialogV2({
    window: { title: t("title"), icon: "fas fa-book-medical", resizable: true },
    position: { width: 800 },
    modal: false,
    form: { closeOnSubmit: false },
    content: "<div></div>",
    buttons: [
      { action: "apply", label: t("apply"), icon: "fas fa-save", default: true,
        callback: () => commit(dialog, dialog.selection) },
      { action: "cancel", label: t("close"), callback: () => dialog.close() }
    ]
  });
  activeDialog = dialog;
  dialog.addEventListener("render", () => mount(dialog));
  dialog.addEventListener("close", () => { activeDialog = null; });
  try {
    await dialog.render({ force: true });
    return dialog;
  } catch (error) {
    activeDialog = null;
    throw error;
  }
}
