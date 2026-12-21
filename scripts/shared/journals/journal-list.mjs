import { t } from "../core/i18n.mjs";
import { bindZoom } from "../core/zoom.mjs";

export function journalTools(hasUndo) {
  const tr = key => foundry.utils.escapeHTML(t(key));
  return `<div class="tools">
      <button type="button" class="select-all"><i class="fas fa-check-double"></i>${tr("select")}</button>
      <button type="button" class="clear">${tr("clear")}</button>
      <button type="button" class="expand">${tr("expand")}</button>
      <button type="button" class="collapse">${tr("collapse")}</button>
      <button type="button" class="undo" ${hasUndo ? "" : "hidden"}><i class="fas fa-undo"></i>${tr("undo")}</button>
      <div class="zoom">
        <button type="button" class="zoom-out" title="${tr("zoomOut")}">A−</button>
        <button type="button" class="zoom-reset" title="${tr("zoomReset")}">100%</button>
        <button type="button" class="zoom-in" title="${tr("zoomIn")}">A+</button>
      </div>
    </div>`;
}

export function bindList(root, groups, labels, previous) {
  const find = selector => root.querySelector(selector);
  const search = find("input[type=search]");
  const filter = find(".filter");
  const folders = [...root.querySelectorAll(".journal-list > details")].map((element, index) => {
    const color = groups[index].folder?.color;
    if (color) element.style.setProperty("--folder-color", color.css ?? String(color));
    return {
      element, name: groups[index].path.toLowerCase(), checkbox: element.querySelector("input"),
      rows: [...element.querySelectorAll(".journal-row")], expanded: false
    };
  });
  const journals = [...root.querySelectorAll("details details")].map(element => ({
    element, checkbox: element.querySelector("input"),
    rows: [...element.querySelectorAll(".journal-row")], expanded: false
  }));
  const branches = [...journals, ...folders];
  const rows = folders.flatMap(folder => folder.rows);
  const selected = new Set(rows.map(row => row.dataset.id).filter(id => previous.has(id)));
  let anchor;
  let filtering = false;

  function sync() {
    const counts = new Map();
    let hidden = 0;
    for (const row of rows) {
      const on = selected.has(row.dataset.id);
      if (on) {
        if (row.hidden) hidden++;
        const name = labels.get(row.dataset.value);
        counts.set(name, (counts.get(name) ?? 0) + 1);
      }
      if (row.ariaPressed !== String(on)) {
        row.ariaPressed = String(on);
        row.firstElementChild.className = on ? "fas fa-square-check" : "fa-regular fa-square";
      }
    }
    for (const { rows, checkbox, element } of branches) {
      let visible = 0, checked = 0;
      for (const row of rows) {
        if (row.hidden) continue;
        visible++;
        if (selected.has(row.dataset.id)) checked++;
      }
      checkbox.disabled = !visible;
      checkbox.checked = visible > 0 && visible === checked;
      checkbox.indeterminate = checked > 0 && checked < visible;
      element.querySelector("summary small").textContent = `${checked} / ${visible}`;
    }
    find("strong").textContent = t("selected", { count: selected.size })
      + (hidden ? ` (${t("hidden", { count: hidden })})` : "");
    find(".breakdown").textContent = [...counts].map(([k, v]) => `${k}: ${v}`).join(" · ");
  }

  function applyFilters() {
    const query = search.value.toLowerCase().trim();
    filtering = Boolean(query || filter.value);
    for (const folder of folders) {
      const match = folder.name.includes(query);
      for (const row of folder.rows) {
        row.hidden = (!match && !row.dataset.journalName?.toLowerCase().includes(query) && !row.querySelector("span").textContent.toLowerCase().includes(query))
          || Boolean(filter.value && filter.value !== row.dataset.value);
      }
    }
    for (const { element, rows, expanded } of branches) {
      element.hidden = rows.length ? rows.every(row => row.hidden) : filtering;
      element.open = filtering || expanded;
    }
    find(".journal-list p").hidden = folders.some(folder => !folder.element.hidden);
    anchor = null;
    sync();
  }

  function select(items, on) {
    for (const row of items) {
      if (on) selected.add(row.dataset.id);
      else selected.delete(row.dataset.id);
    }
    anchor = null;
    sync();
  }
  for (const folder of branches) {
    folder.element.ontoggle = () => {
      if (!filtering) folder.expanded = folder.element.open;
    };
    folder.checkbox.onchange = () => select(folder.rows.filter(row => !row.hidden), folder.checkbox.checked);
  }
  find(".journal-list").onclick = event => {
    const row = event.target.closest(".journal-row");
    if (!row) return;
    let range = [row];
    if (event.shiftKey && anchor) {
      const visible = rows.filter(item => !item.hidden && !item.closest("details:not([open])"));
      const a = visible.indexOf(anchor), b = visible.indexOf(row);
      if (a >= 0 && b >= 0) range = visible.slice(Math.min(a, b), Math.max(a, b) + 1);
    }
    select(range, !selected.has(row.dataset.id));
    anchor = row;
  };
  find(".journal-list").oncontextmenu = event => {
    const row = event.target.closest(".journal-row, summary[data-journal]");
    if (!row) return;
    event.preventDefault();
    const journal = game.journal.get(row.dataset.journal ?? row.dataset.id);
    if (journal?.isOwner) journal.sheet?.render(true, row.dataset.page ? { pageId: row.dataset.page } : {});
  };
  search.oninput = filter.onchange = applyFilters;
  search.onkeydown = event => { if (event.key === "Enter") event.preventDefault(); };
  find(".select-all").onclick = () => select(rows.filter(row => !row.hidden), true);
  find(".clear").onclick = () => select(rows, false);
  find(".expand").onclick = () => branches.forEach(f => f.element.open = true);
  find(".collapse").onclick = () => branches.forEach(f => f.element.open = false);
  bindZoom(root, "fvtt-journal-macros-scale");
  sync();
  search.focus();
  return selected;
}
