import { t } from "../../shared/core/i18n.mjs";
import { canMerge, mergedData, pageGroups } from "../../shared/journals/journal-merge.mjs";

const msg = (key, data) => t("merge_" + key, data);
const esc = value => foundry.utils.escapeHTML(String(value));
const label = key => esc(msg(key));

function folderPath(folder) {
  const names = [];
  for (let f = folder; f; f = f.folder) names.unshift(f.name);
  return names.join(" / ");
}

function layout(folders) {
  const options = folders.map(f => `<option value="${esc(f.id)}">${esc(folderPath(f))}</option>`).join("");
  return `<div class="wb-merge">
    <div class="jm-fields">
      <label>${esc(t("splitName"))}<input type="text" name="journalName" required></label>
      <label>${esc(t("splitFolder"))}<select name="folderId"><option value="">${esc(t("splitRoot"))}</option>${options}</select></label>
    </div>
    <div class="jm-panels">
      <section>
        <strong>${label("sources")}</strong>
        <input type="search" placeholder="${label("search")}">
        <div class="jm-list"></div>
      </section>
      <section>
        <strong class="jm-count"></strong>
        <label><input type="checkbox" name="grouped" checked> ${label("group")}</label>
        <div class="jm-order"></div>
      </section>
    </div>
    <small>${label("hint")}</small>
  </div>`;
}

function bind(dialog, journals, Journal) {
  const root = dialog.element.querySelector(".wb-merge");
  const get = selector => root.querySelector(selector);
  const list = get(".jm-list"), order = get(".jm-order"), search = get("input[type=search]");
  const grouped = get("[name=grouped]");
  const selected = [];
  const snapshots = new Map();
  const signature = journal => JSON.stringify(pageGroups(journal).map(({ category, pages }) =>
    [category?.id, category?.name, pages.map(p => [p.id, p.name, p.type])]));
  let saving = false;

  function sources() {
    const term = search.value.toLowerCase().trim();
    list.innerHTML = journals.filter(j => [folderPath(j.folder), j.name].join(" / ").toLowerCase().includes(term))
      .map(j => `<button type="button" data-id="${esc(j.id)}" aria-pressed="${selected.includes(j)}">
        <i class="fas fa-${selected.includes(j) ? "check" : "plus"}"></i>
        <span>${esc(j.name)}<small>${esc(folderPath(j.folder))}</small></span><b>${j.pages.size}</b>
      </button>`).join("") || label("empty");
  }

  function preview() {
    snapshots.clear();
    for (const journal of selected) snapshots.set(journal, signature(journal));
    const expanded = new Set(Array.from(order.querySelectorAll("details[open]"), d => d.dataset.id));
    get(".jm-count").textContent = msg("count", { journals: selected.length,
      pages: selected.reduce((n, j) => n + j.pages.size, 0) });
    order.innerHTML = selected.map((journal, i) => {
      const action = (key, icon, disabled = false) => `<button type="button" data-move="${key}"
        title="${label(key)}" aria-label="${label(key)}" ${disabled ? "disabled" : ""}><i class="fas fa-${icon}"></i></button>`;
      return `<article data-index="${i}"><details data-id="${esc(journal.id)}" ${expanded.has(journal.id) ? "open" : ""}>
        <summary>${i + 1}. ${esc(journal.name)} · ${journal.pages.size}</summary>
        ${pageGroups(journal).map(({ category, pages }) =>
          (grouped.checked ? `<b>${esc([journal.name, category?.name].filter(Boolean).join(" / "))}</b>` : "")
          + pages.map(p => `<div>${esc(p.name)}</div>`).join("")).join("")}
        </details><div>${action("up", "arrow-up", !i)}${action("down", "arrow-down", i === selected.length - 1)}
          ${action("remove", "times")}</div></article>`;
    }).join("") || label("drop");
    sources();
  }

  search.oninput = sources;
  search.onkeydown = event => { if (event.key === "Enter") event.preventDefault(); };
  grouped.onchange = preview;
  list.onclick = event => {
    const button = event.target.closest("button");
    if (!button) return;
    const journal = journals.find(j => j.id === button.dataset.id);
    if (selected.includes(journal)) selected.splice(selected.indexOf(journal), 1);
    else selected.push(journal);
    preview();
  };
  order.onclick = event => {
    const button = event.target.closest("[data-move]");
    if (!button || button.disabled) return;
    const i = Number(button.closest("article").dataset.index);
    const [journal] = selected.splice(i, 1);
    const move = button.dataset.move;
    if (move !== "remove") selected.splice(i + (move === "up" ? -1 : 1), 0, journal);
    preview();
  };
  root.ondragover = event => event.preventDefault();
  root.ondrop = event => {
    event.preventDefault();
    event.stopPropagation();
    let data;
    try { data = JSON.parse(event.dataTransfer.getData("text/plain")); } catch { return; }
    const journal = journals.find(j => j.uuid === data?.uuid);
    if (!journal) return ui.notifications.warn(label("invalid"));
    if (!selected.includes(journal)) selected.push(journal);
    preview();
  };
  preview();

  return async () => {
    if (saving) return;
    const name = get("[name=journalName]").value.trim();
    const folder = get("[name=folderId]").value || null;
    if (!name || selected.length < 2) return ui.notifications.warn(label("required"));
    if (!Journal.canUserCreate(game.user) || (folder && game.folders.get(folder)?.type !== "JournalEntry")) {
      return ui.notifications.warn(esc(t("splitPermission")));
    }
    if (!selected.every(j => game.journal.get(j.id) === j && canMerge(j) && snapshots.get(j) === signature(j))) {
      return ui.notifications.warn(esc(t("splitChanged")));
    }
    saving = root.inert = true;
    let result;
    try {
      const data = mergedData({ journals: selected, name, folder, grouped: grouped.checked,
        randomID: () => foundry.utils.randomID() });
      result = await Journal.create(data, { keepId: true, keepEmbeddedIds: true, renderSheet: false });
      if (result?.id !== data._id || !data.pages.every(p => result.pages.has(p._id))
        || !data.categories.every(c => result.categories.has(c._id))) throw Error(t("splitError"));
    } catch (error) {
      console.error(error);
      ui.notifications.error(esc(t("splitError")));
      return;
    } finally {
      saving = root.inert = false;
    }
    ui.notifications.info(esc(t("splitDone", { name, n: result.pages.size })));
    await dialog.close();
    try { await result.sheet.render({ force: true }); }
    catch { ui.notifications.warn(esc(t("qrt_openFailed"))); }
    return result;
  };
}

export async function mergeJournals() {
  const Journal = globalThis.CONFIG?.JournalEntry?.documentClass;
  if (!globalThis.game?.journal || !game.folders || !Journal?.canUserCreate(game.user)) {
    ui.notifications.warn(esc(t("splitPermission")));
    return null;
  }
  const journals = game.journal.contents.filter(canMerge).sort((a, b) => a.name.localeCompare(b.name));
  if (journals.length < 2) {
    ui.notifications.warn(label("invalid"));
    return null;
  }
  const folders = game.folders.contents.filter(f => f.type === "JournalEntry" && !f.pack)
    .sort((a, b) => folderPath(a).localeCompare(folderPath(b)));
  let commit;
  const dialog = new foundry.applications.api.DialogV2({
    window: { title: msg("title"), icon: "fas fa-book", resizable: true },
    position: { width: Math.min(850, innerWidth * .94) },
    modal: false, form: { closeOnSubmit: false }, content: layout(folders),
    buttons: [
      { action: "merge", label: label("run"), icon: "fas fa-book", default: true, callback: () => commit() },
      { action: "cancel", label: esc(t("close")), callback: () => dialog.close() }
    ]
  });
  dialog.addEventListener("render", () => { commit = bind(dialog, journals, Journal); }, { once: true });
  await dialog.render({ force: true });
  return dialog;
}
