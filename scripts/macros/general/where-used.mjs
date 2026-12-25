import { t } from "../../shared/core/i18n.mjs";
import { findUses, replaceUses } from "../../shared/where-used/references.mjs";

const msg = (key, data) => t("wu_" + key, data);
const esc = value => foundry.utils.escapeHTML(String(value));
const label = key => esc(msg(key));
const resolve = uuid => (foundry.utils.fromUuid ?? globalThis.fromUuid)(uuid);
const typeName = doc => t("qrt_" + doc.documentName);

function content() {
  const input = key => `<div class="wu-line">
    <input data-${key} type="text" placeholder="${label(key)}" aria-label="${label(key)}">
    <button type="button" data-file title="${label("file")}"><i class="fas fa-folder-open"></i></button>
    <button type="button" data-run="${key}">${label(key === "target" ? "search" : "replace")}</button>
  </div>`;
  return `<div class="wb-uses">
    ${input("target")}
    <strong role="status" data-status></strong>
    <input type="search" data-filter placeholder="${label("filter")}" hidden>
    <div class="wu-list"></div>
    <details data-edit hidden><summary>${label("edit")}</summary>
      <p>${label("limits")}</p>
      <label><input type="checkbox" data-all> ${label("all")}</label>
      ${input("next")}
    </details>
  </div>`;
}

async function parse(text) {
  const value = text.trim().replace(/^@UUID\[([^\]]+)\].*$/, "$1").split("#")[0];
  if (!value) return null;
  if (/^(?:Compendium|Actor|JournalEntry|Item|Scene|Macro|Cards|Playlist|RollTable)\./.test(value)
      && !value.includes("/")) return await resolve(value);
  return /[/.]/.test(value) && !/["'<>\n\r]/.test(value) && !/^(?!https?:)[a-z][\w+.-]*:/i.test(value)
    ? value.split("?")[0] : null;
}

function bind(dialog, initial) {
  const root = dialog.element.querySelector(".wb-uses");
  const get = selector => root.querySelector(selector);
  const target = get("[data-target]"), next = get("[data-next]"), list = get(".wu-list");
  const filter = get("[data-filter]"), edit = get("[data-edit]"), all = get("[data-all]");
  const status = get("[data-status]");
  let rows = [], current, busy = false;
  status.textContent = msg("hint");

  function clear() {
    current = null;
    rows = [];
    list.replaceChildren();
    filter.value = next.value = "";
    edit.open = all.checked = false;
    filter.hidden = edit.hidden = true;
    status.textContent = msg("hint");
  }

  function display() {
    const term = filter.value.trim().toLowerCase();
    const visible = rows.filter(row => row.title.toLowerCase().includes(term));
    all.checked = false;
    list.innerHTML = Array.from(Map.groupBy(visible, r => r.code ? msg("possible") : typeName(r.root)),
      ([name, group]) => `<details open><summary>${esc(name)} · ${group.length}</summary>${group.map(row =>
        `<div class="wu-row">
          <input type="checkbox" value="${row.index}" aria-label="${label("edit")}" ${row.editable ? "" : "disabled"}>
          <button type="button" data-open="${row.index}" title="${label("open")}">
            <span>${esc(row.root.name)}${row.context ? " › " + esc(row.context) : ""}</span>
            <small>${esc(row.field)}${row.ranges.length > 1 ? " × " + row.ranges.length : ""}</small>
            <i class="fas fa-arrow-up-right-from-square"></i>
          </button>
        </div>`).join("")}</details>`).join("") || label("empty");
    edit.hidden = !visible.some(r => r.editable);
  }

  async function search() {
    clear();
    current = await parse(target.value);
    if (!current) return void (status.textContent = msg("invalid"));
    const report = await findUses(game, current, count => {
      status.textContent = msg("progress", { count });
      return root.isConnected;
    });
    if (!report || !root.isConnected) return;
    rows = report.rows;
    rows.forEach((row, index) => {
      row.index = index;
      row.title = [typeName(row.root), row.root.name, row.context, row.field].join(" ").toLowerCase();
    });
    status.textContent = msg("report", { name: current.name ?? current, count: rows.length,
      docs: new Set(rows.map(r => r.root.uuid)).size, scanned: report.scanned, errors: report.errors });
    filter.hidden = !rows.length;
    display();
  }

  async function replace() {
    const selected = Array.from(list.querySelectorAll("input:checked"), el => rows[el.value]);
    if (!selected.length) return ui.notifications.warn(label("select"));
    const dest = await parse(next.value);
    const from = current?.uuid ?? current, to = dest?.uuid ?? dest;
    if (!dest || from === to || current.documentName !== dest.documentName) {
      return ui.notifications.warn(label("invalid"));
    }
    const ok = await foundry.applications.api.DialogV2.confirm({
      window: { title: msg("replace") },
      content: `<p>${esc(from)} → ${esc(to)}</p><p>${esc(msg("confirm", { count: selected.length }))}</p>`,
      yes: { default: false }, no: { default: true }, rejectClose: false
    });
    if (!ok || !root.isConnected) return;
    const result = await replaceUses(selected, to, resolve, game.user);
    ui.notifications[result.skipped ? "warn" : "info"](esc(msg("done", result)));
    await search();
  }

  async function run(action) {
    if (busy) return;
    busy = root.inert = true;
    try {
      await action();
    } catch (error) {
      console.error("Where Used", error);
      ui.notifications.error(label("failed"));
    } finally {
      busy = root.inert = false;
    }
  }

  target.oninput = clear;
  filter.oninput = display;
  all.onchange = () => {
    for (const box of list.querySelectorAll("input:enabled")) box.checked = all.checked;
  };
  list.onchange = () => { all.checked = !list.querySelector("input:enabled:not(:checked)"); };
  list.onclick = event => {
    const button = event.target.closest("[data-open]");
    if (!button) return;
    const { source, root: parent } = rows[button.dataset.open];
    run(async () => {
      if (source.documentName === "JournalEntryPage") {
        await parent.sheet.render({ force: true, pageId: source.id });
      } else if (parent.documentName === "Scene") await parent.view();
      else await parent.sheet.render({ force: true });
    });
  };
  for (const field of [target, next]) {
    const action = field === target ? search : replace;
    const line = field.parentElement;
    line.querySelector("[data-run]").onclick = () => run(action);
    field.onkeydown = event => {
      if (event.key === "Enter") {
        event.preventDefault();
        event.stopPropagation();
        run(action);
      }
    };
    function accept(value) {
      if (busy || !value) return;
      field.value = value;
      if (field === target) run(search);
    }
    line.ondragover = event => event.preventDefault();
    line.ondrop = event => {
      event.preventDefault();
      event.stopPropagation();
      const text = event.dataTransfer.getData("text/plain");
      try {
        const data = JSON.parse(text);
        accept(data.uuid ?? data.path ?? data.src);
      } catch { accept(text); }
    };
    line.querySelector("[data-file]").onclick = () => {
      const Picker = foundry.applications.apps.FilePicker;
      new Picker({ type: "any", callback: accept }).render({ force: true });
    };
  }
  if (initial) {
    target.value = initial.uuid ?? initial;
    run(search);
  }
}

export async function whereUsed({ target } = {}) {
  if (!globalThis.game?.user?.isGM || !game.scenes || !game.journal) {
    ui.notifications.warn(label("denied"));
    return null;
  }
  const dialog = new foundry.applications.api.DialogV2({
    window: { title: msg("title"), icon: "fas fa-magnifying-glass", resizable: true },
    position: { width: Math.min(680, window.innerWidth - 24) },
    modal: false, form: { closeOnSubmit: false }, content: content(),
    buttons: [{ action: "cancel", label: esc(t("close")), callback: () => dialog.close() }]
  });
  dialog.addEventListener("render", () => bind(dialog, target), { once: true });
  await dialog.render({ force: true });
  return dialog;
}
