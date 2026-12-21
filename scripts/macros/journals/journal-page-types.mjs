import { groupByFolder } from "../../shared/core/folders.mjs";
import { t } from "../../shared/core/i18n.mjs";
import { bindList, journalTools } from "../../shared/journals/journal-list.mjs";
import { planPageChanges, writePages } from "../../shared/journals/page-types.mjs";

let activeDialog, lastChange;
let busy = false;

function types() {
  const registered = game.documentTypes?.JournalEntryPage ?? ["text", "image", "pdf", "video"];
  return registered.filter(type => type !== "base").sort();
}

function mount(dialog, previous = new Set()) {
  const html = foundry.utils.escapeHTML;
  const tr = (key, data) => html(t(key, data));
  const groups = groupByFolder(game.journal.contents.filter(journal => journal.isOwner));
  const labels = new Map();
  function label(type) {
    if (!labels.has(type)) {
      const key = CONFIG.JournalEntryPage?.typeLabels?.[type] || `TYPES.JournalEntryPage.${type}`;
      const text = game.i18n.localize(key);
      labels.set(type, text && text !== key ? text : type.toUpperCase());
    }
    return labels.get(type);
  }
  const options = types().map(type =>
    `<option value="${html(type)}">${html(label(type))} (${html(type)})</option>`).join("");

  function journalRows(journal) {
    const pages = [...journal.pages.contents].sort((a, b) => a.sort - b.sort);
    const rows = pages.map(page => `<button type="button" class="journal-row" aria-pressed="false"
        data-id="${html(journal.id)}:${html(page.id)}" data-journal="${html(journal.id)}"
        data-journal-name="${html(journal.name)}" data-page="${html(page.id)}" data-value="${html(page.type)}">
        <i class="fa-regular fa-square"></i><span>${html(page.name)}</span>
        <small title="${html(page.type)}">${html(label(page.type))}</small>
      </button>`).join("");
    return `<details>
      <summary data-journal="${html(journal.id)}">
        <input type="checkbox" aria-label="${tr("selectPages", { name: journal.name })}">
        <i class="fas fa-book"></i><span>${html(journal.name)}</span><small></small>
      </summary>${rows || tr("noPages")}
    </details>`;
  }
  const folders = groups.map(({ folder, path, documents }) => `<details>
    <summary><input type="checkbox" aria-label="${tr("selectPages", { name: path })}">
      <i class="fas ${folder ? "fa-folder" : "fa-book-open"}"></i><span>${html(path)}</span><small></small>
    </summary>${documents.map(journalRows).join("")}
  </details>`).join("");

  const root = document.createElement("div");
  root.className = "wbm-journals";
  root.innerHTML = `<div class="filters">
      <input type="search" placeholder="${tr("pageSearch")}" aria-label="${tr("pageSearch")}">
      <select class="filter" aria-label="${tr("allTypes")}"><option value="">${tr("allTypes")}</option>${options}</select>
    </div>
    ${journalTools(lastChange)}
    <div class="journal-list">${folders}<p hidden>${tr("empty")}</p></div>
    <div class="destination">
      <select class="target" aria-label="${tr("chooseType")}"><option value="">${tr("chooseType")}</option>${options}</select>
      <strong aria-live="polite"></strong>
    </div>
    <div class="breakdown"></div>
    <div class="hint">${tr("pageHint")}</div>`;
  const container = dialog.element.querySelector(".dialog-content");
  const old = container.querySelector(".wbm-journals");
  container.replaceChildren(root);
  dialog.selection = bindList(root, groups, labels, previous);
  root.querySelector(".undo").onclick = () => commit(dialog, true);
  if (old) {
    for (const selector of ["input[type=search]", ".filter", ".target"]) {
      root.querySelector(selector).value = old.querySelector(selector).value;
    }
    root.querySelector(".filter").dispatchEvent(new Event("change"));
  }
}

async function commit(dialog, undo = false) {
  if (busy || (undo && !lastChange)) return;
  const pending = lastChange?.changes.filter(item => !item.before && !game.journal.get(item.journalId)?.pages.has(item.pageId));
  if (!undo && pending?.length) return ui.notifications.warn(t("recoveryFailed", { count: pending.length }));
  const target = dialog.element.querySelector(".target");
  if (!undo && !dialog.selection.size) return ui.notifications.warn(t("choosePages"));
  if (!undo && !types().includes(target.value)) return ui.notifications.warn(t("chooseType"));
  const plan = undo ? lastChange : planPageChanges(game.journal, dialog.selection, target.value);
  const { changes } = plan;
  const skipped = !undo && (plan.same || plan.missing) ? t("pagesSkipped", plan) : "";
  if (!changes.length) return ui.notifications.info(skipped);
  const label = undo ? plan.label : target.selectedOptions[0].textContent;
  const question = t(undo ? "undoPagesQuestion" : "pageQuestion", { count: changes.length, label, time: plan.time });
  const html = foundry.utils.escapeHTML;
  busy = true;
  try {
    const confirmed = await foundry.applications.api.DialogV2.confirm({
      window: { title: t(undo ? "undoPagesTitle" : "changeType") }, modal: true,
      content: `<p>${html(question)}</p>${skipped ? `<p>${html(skipped)}</p>` : ""}
        <p>${html(t("warning"))}</p>${undo ? "" : `<p><strong>${html(t("systemWarning"))}</strong></p>`}`,
      yes: { label: t(undo ? "restore" : "changeType") }, no: { label: t("cancel") }
    });
    if (!confirmed || !dialog.rendered) return;
    const { done, missing } = await writePages(game.journal, changes);
    if (undo) {
      plan.changes = changes.filter(item => !done.has(item));
      for (const item of missing) item.before = null;
      if (!plan.changes.length) lastChange = null;
    } else if (done.size || missing.length) {
      lastChange = { label, time: new Date().toLocaleTimeString(),
        changes: [...done.keys(), ...missing].map(item => ({
          ...item, before: done.get(item) ?? null, after: item.before
        })) };
    }
    const message = t(undo ? "pagesRestored" : "pagesUpdated", { done: done.size, total: changes.length });
    if (missing.length) ui.notifications.error(t("recoveryFailed", { count: missing.length }), { permanent: true });
    if (done.size === changes.length) ui.notifications.info(message);
    else ui.notifications.warn(t("pagesPartial", { message }));
    if (!dialog.rendered) return;
    if (!undo && done.size === changes.length) await dialog.close();
    else mount(dialog, dialog.selection);
  } catch (error) {
    console.error(t("pageTitle"), error);
    ui.notifications.error(t("pageError"));
  } finally {
    busy = false;
  }
}

export async function changeJournalPageTypes() {
  if (activeDialog) {
    activeDialog.bringToFront();
    return activeDialog;
  }
  if (busy) return;
  if (!game.journal.contents.some(doc => doc.isOwner)) {
    ui.notifications.warn(t("noJournals"));
    return;
  }
  if (!types().length) {
    ui.notifications.warn(t("noTypes"));
    return;
  }
  const dialog = new foundry.applications.api.DialogV2({
    window: { title: t("pageTitle"), icon: "fas fa-file-alt", resizable: true },
    position: { width: 800 }, modal: false, form: { closeOnSubmit: false }, content: "<div></div>",
    buttons: [
      { action: "apply", label: t("changeType"), icon: "fas fa-save", default: true, callback: () => commit(dialog) },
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
