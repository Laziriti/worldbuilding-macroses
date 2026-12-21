import { t } from "../../shared/core/i18n.mjs";
import { bindZoom } from "../../shared/core/zoom.mjs";
import { buildPages, deletableIds, describe, splitHTML } from "../../shared/journals/journal-split.mjs";

const storageKey = "foundry-journal-splitter-v2";
let active, busy = false;

const previewTags = new Set([
  "p", "div", "br", "hr", "h1", "h2", "h3", "h4", "h5", "h6", "blockquote", "pre", "code",
  "strong", "b", "em", "i", "u", "s", "del", "sub", "sup", "mark", "small", "ul", "ol", "li",
  "dl", "dt", "dd", "figure", "figcaption", "table", "caption", "thead", "tbody", "tfoot", "tr", "th", "td"
]);

function pagePreview(html) {
  const template = document.createElement("template");
  template.innerHTML = html;
  const host = document.createElement("div");
  host.className = "page-preview";
  const shadow = host.attachShadow({ mode: "open" });
  const style = document.createElement("style");
  style.textContent = "img{max-width:100%}pre{white-space:pre-wrap}table{border-collapse:collapse}td,th{border:1px solid #888;padding:.25em}";
  shadow.append(style);

  // Shadow DOM isolates styles. Only create passive elements from the inert template.
  function copy(source, target) {
    for (const node of source.childNodes) {
      if (node.nodeType === Node.TEXT_NODE) {
        target.append(node.data);
        continue;
      }
      if (!(node instanceof HTMLElement) || node.matches("script,style,iframe,object,template,noscript")) continue;
      if (node.localName === "img") {
        const src = node.getAttribute("src");
        const url = src && URL.parse(src, document.baseURI);
        if (url && (url.origin === location.origin || /^data:image\//i.test(url.href))) {
          const image = document.createElement("img");
          image.alt = node.alt;
          image.src = url.href;
          target.append(image);
        } else target.append(node.alt);
      } else if (previewTags.has(node.localName)) {
        const element = document.createElement(node.localName);
        if (node.matches("td,th")) {
          element.colSpan = node.colSpan;
          element.rowSpan = node.rowSpan;
        }
        target.append(element);
        copy(node, element);
      } else copy(node, target);
    }
  }
  copy(template.content, shadow);
  return host;
}

function size(bytes) {
  return bytes < 1024 ? t("splitBytes", { n: bytes }) : t("splitKb", { n: (bytes / 1024).toFixed(1) });
}

function available(journal) {
  return journal?.isOwner && game.journal.get(journal.id) === journal;
}

function checkSource(journal, sources) {
  if (!available(journal) || sources.some(source => {
    const page = journal.pages.get(source.id);
    return !page || page.isOwner === false || page.type !== "text" || (page.text?.content ?? "") !== source.html;
  })) throw Error(t("splitChanged"));
}

async function save({ journal, sources, sections, settings, name, folderName, action, progress }) {
  const same = settings.targetDestination === "same";
  const ids = deletableIds(sources, sections);
  const Journal = CONFIG.JournalEntry.documentClass ?? globalThis.JournalEntry;
  const Folder = CONFIG.Folder?.documentClass ?? globalThis.Folder;
  const archiveName = t("splitArchiveName");
  const archive = game.folders.contents.find(f => f.type === "JournalEntry" && f.name === archiveName && !f.folder);
  const newFolder = !same && settings.folderId === "__new__";
  if (newFolder && !folderName) return ui.notifications.warn(t("splitFolderName"));
  if ((!same && (!Journal || Journal.canUserCreate?.(game.user) === false)) ||
      ((newFolder || (action === "archive" && !archive)) && (!Folder || Folder.canUserCreate?.(game.user) === false))) {
    return ui.notifications.warn(t("splitPermission"));
  }
  if (action !== "keep") {
    if (action === "delete" && !ids.length) return ui.notifications.warn(t("splitNone"));
    const question = t(action === "delete" ? "splitConfirmDelete" : "splitConfirmArchive",
      { name: journal.name, n: ids.length });
    if (!await foundry.applications.api.DialogV2.confirm({
      window: { title: t("splitTitle") }, modal: true, content: `<p>${foundry.utils.escapeHTML(question)}</p>`
    })) return;
  }
  checkSource(journal, sources);
  progress.hidden = false;
  progress.value = 15;
  const makeFolder = name => Folder.create({ name, type: "JournalEntry", folder: null });
  if (same && settings.folderId === "__new__") settings.folderId = "";
  if (newFolder) settings.folderId = (await makeFolder(folderName)).id;
  checkSource(journal, sources);
  const offset = same ? journal.pages.contents.reduce((max, page) => Math.max(max, page.sort || 0), 0) : 0;
  const pages = buildPages(sections, settings, journal, offset);
  progress.value = 40;
  let target = journal;
  if (same) {
    const created = await journal.createEmbeddedDocuments("JournalEntryPage", pages);
    if (created?.length !== pages.length) throw Error(t("splitError"));
  } else {
    const data = { name, folder: settings.folderId || null, pages };
    if (settings.copyPermissions && journal.ownership) data.ownership = { ...journal.ownership };
    target = await Journal.create(data);
    if (target?.pages.size !== pages.length) throw Error(t("splitError"));
  }
  progress.value = 80;
  try {
    if (action === "delete") {
      checkSource(journal, sources);
      await journal.deleteEmbeddedDocuments("JournalEntryPage", ids);
      if (ids.some(id => journal.pages.has(id))) throw Error(t("splitPartial"));
    } else if (action === "archive" && !same) {
      const folder = archive ?? await makeFolder(archiveName);
      checkSource(journal, sources);
      await journal.update({ folder: folder.id });
    }
    ui.notifications.info(t("splitDone", { name: target.name, n: pages.length }));
  } catch (error) {
    console.error(error);
    ui.notifications.error(t("splitPartial"));
  }
  progress.value = 100;
  try { localStorage.setItem(storageKey, JSON.stringify(settings)); } catch (error) { console.warn(error); }
  return target;
}

function mount(dialog) {
  let saved;
  try { saved = JSON.parse(localStorage.getItem(storageKey)); } catch {}
  const esc = foundry.utils.escapeHTML;
  const tr = (key, data) => esc(t("split" + key, data));
  const option = (value, label) => `<option value="${esc(value)}">${esc(label)}</option>`;
  const button = (cls, label) => `<button type="button" class="${cls}">${label}</button>`;
  const checkbox = (key, label) => `<label><input type="checkbox" class="${key}" ${saved?.[key] === false ? "" : "checked"}> ${tr(label)}</label>`;
  const journals = game.journal.contents.filter(available).sort((a,b) => a.name.localeCompare(b.name));
  const folders = game.folders.contents.filter(f => f.type === "JournalEntry").map(f => {
    const path = [f.name];
    for (let p = f.folder; p; p = p.folder) path.unshift(p.name);
    return [f.id, path.join(" / ")];
  }).sort((a,b) => a[1].localeCompare(b[1]));
  const types = (game.documentTypes?.JournalEntryPage ?? Object.keys(CONFIG.JournalEntryPage?.typeLabels ?? {}))
    .filter(type => type !== "base");
  if (!types.includes("text")) types.unshift("text");
  const typeOptions = types.map(type => {
    const key = CONFIG.JournalEntryPage?.typeLabels?.[type] || "TYPES.JournalEntryPage." + type;
    const label = game.i18n.localize(key);
    return option(type, label && label !== key ? label : type.toUpperCase());
  }).join("");
  const modes = ["headings", "hr", "marker", "regex"];
  const steps = ["Source", "Pages", "Mode", "Save"];
  const levels = [1,2,3,4,5,6];
  let journal, sources = [], sections = [];
  let mode = modes.includes(saved?.splitMode) ? saved.splitMode : "headings";
  let defaultPageType = types.includes(saved?.defaultPageType) ? saved.defaultPageType : "text";
  let defaultTextFormat = saved?.defaultTextFormat === 2 ? 2 : 1;
  const root = document.createElement("div");
  root.className = "wbm-split";
  root.addEventListener("keydown", event => {
    if (event.key === "Enter" && event.target.matches("input")) {
      event.preventDefault();
      event.stopPropagation();
    }
  });
  root.innerHTML = `
    <div class="bar">
      ${steps.map((key,i) => button("step", (i+1) + ". " + tr(key))).join("")}
      <div class="zoom">${button("zoom-out","A−")}${button("zoom-reset","100%")}${button("zoom-in","A+")}</div>
    </div>
    <div class="panels"><div class="controls">
      <section>
        <strong>1. ${tr("Source")}</strong>
        <div class="drop"><i class="fas fa-book"></i> ${tr("Drop")}</div>
        <select class="source" aria-label="${tr("Source")}"><option value="">${tr("Pick",{n:journals.length})}</option>
          ${journals.map(j => option(j.id, j.name + " (" + j.pages.size + ")")).join("")}</select>
      </section>
      <section hidden><strong>2. ${tr("Pages")}</strong><div class="pages list"></div></section>
      <section hidden>
        <strong>3. ${tr("Mode")}</strong>
        <div class="bar">${modes.map(m => button("mode " + m,tr(m[0].toUpperCase()+m.slice(1)))).join("")}</div>
        <div class="levels bar">${levels.map(n => button("level","H"+n)).join("")}</div>
        <input type="text" class="customMarker" placeholder="${tr("Marker")}">
        <input type="text" class="regexPattern" placeholder="${tr("Regex")}">
        ${checkbox("removeFirstHeading","Remove")}
        <b class="count"></b>
        <input type="search" class="filter" placeholder="${tr("Filter")}">
        <div class="bar"><small>${tr("Hint")}</small>${button("reset",tr("Reset"))}</div>
        <div class="sections list"></div>
      </section>
      <section hidden>
        <strong>4. ${tr("Save")}</strong>
        <label>${tr("Destination")}<select class="targetDestination">
          <option value="new">${tr("New")}</option><option value="same">${tr("Same")}</option>
        </select></label>
        <div class="new-fields">
          <label>${tr("Name")}<input type="text" class="name"></label>
          <label>${tr("Folder")}<select class="folderId"><option value="">${tr("Root")}</option>
            ${folders.map(([id,path]) => option(id,path)).join("")}
            <option value="__new__">${tr("CreateFolder")}</option></select></label>
          <input type="text" class="folderName" placeholder="${tr("FolderName")}">
          ${checkbox("copyPermissions","Copy")}
        </div>
        <label>${tr("Template")}<input type="text" class="namingTemplate"></label>
        <small>{heading} · {N} · {NN} · {journal} · {page} · {level}</small>
        ${checkbox("preserveHierarchy","Hierarchy")}
        <b>${tr("Types")}</b><div class="types list"></div><small class="blank">${tr("Blank")}</small>
        <label>${tr("Action")}<select class="action"><option value="keep">${tr("Keep")}</option>
          <option value="delete"></option><option value="archive">${tr("Archive")}</option></select></label>
      </section>
    </div><div class="preview"></div></div>
    <progress class="progress" hidden max="100"></progress>`;
  dialog.element.querySelector(".dialog-content").replaceChildren(root);
  const get = cls => root.querySelector("." + cls);
  const all = selector => [...root.querySelectorAll(selector)];
  const panels = all(".controls > section");
  bindZoom(root, "fvtt-journal-macros-scale");
  get("zoom-out").title = t("zoomOut");
  get("zoom-in").title = t("zoomIn");
  get("zoom-reset").title = t("zoomReset");
  for (const [key, fallback] of Object.entries({ customMarker:"<!-- split -->", regexPattern:"", namingTemplate:"{heading}" })) {
    get(key).value = saved?.[key] ?? fallback;
  }
  if (saved?.targetDestination === "same") get("targetDestination").value = "same";
  if (folders.some(([id]) => id === saved?.folderId)) get("folderId").value = saved.folderId;
  function settings() {
    return {
      splitMode: mode, headingLevels: levels.filter(n => all(".level")[n-1].ariaPressed === "true"),
      customMarker: get("customMarker").value, regexPattern: get("regexPattern").value,
      namingTemplate: get("namingTemplate").value, removeFirstHeading: get("removeFirstHeading").checked,
      targetDestination: get("targetDestination").value, folderId: get("folderId").value,
      copyPermissions: get("copyPermissions").checked, preserveHierarchy: get("preserveHierarchy").checked,
      defaultPageType, defaultTextFormat
    };
  }

  function selectJournal(doc) {
    if (doc && !available(doc)) return ui.notifications.warn(t("splitBadSource"));
    journal = doc;
    get("source").value = doc?.id ?? "";
    get("name").value = doc ? t("splitDefault",{ name:doc.name }) : "";
    get("action").value = "keep";
    get("filter").value = "";
    const pages = (doc?.pages.contents ?? []).filter(p => p.type === "text" && p.isOwner !== false)
      .sort((a,b) => a.sort - b.sort);
    get("pages").innerHTML = pages.length ? `
      <label><input type="checkbox" class="all">${tr("All",{n:pages.length})}</label>
      ${pages.map(p => `<label><input type="checkbox" class="page" ${pages.length === 1 ? "checked" : ""}>
        <span>${esc(p.name)}</span><small>${esc(size(new Blob([p.text?.content ?? ""]).size))}</small></label>`).join("")}`
      : tr("Empty");
    get("pages").onchange = event => {
      if (event?.target === get("all")) for (const box of all(".page")) box.checked = get("all").checked;
      const boxes = all(".page");
      sources = pages.filter((_,i) => boxes[i].checked).map(p => ({
        id:p.id, name:p.name, html:p.text?.content ?? ""
      }));
      if (pages.length) {
        get("all").checked = sources.length === pages.length;
        get("all").indeterminate = sources.length > 0 && sources.length < pages.length;
      }
      rebuild();
    };
    get("pages").onchange();
  }

  function rebuild() {
    const config = settings();
    get("action").value = "keep";
    all(".mode").forEach((el,i) => el.ariaPressed = String(modes[i] === mode));
    get("levels").hidden = mode !== "headings";
    get("customMarker").hidden = mode !== "marker";
    get("regexPattern").hidden = mode !== "regex";
    let invalid = false;
    try {
      sections = sources.flatMap(source => splitHTML(source.html,config).map(part => ({
        ...part, ids:[source.id], sourceName:source.name, included:true, type:defaultPageType, format:defaultTextFormat
      })));
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      sections = [];
      invalid = true;
    }
    refresh();
    if (invalid) get("count").textContent = t("splitInvalid");
  }

  function refresh() {
    sections.forEach(s => describe(s,get("removeFirstHeading").checked));
    renderList();
    renderOutput();
  }

  function renderList() {
    const query = get("filter").value.trim().toLowerCase();
    const list = get("sections");
    list.replaceChildren();
    sections.forEach((s,i) => {
      if (query && ![s.title,s.custom].some(text => text?.toLowerCase().includes(query))) return;
      const row = document.createElement("div");
      row.className = "part";
      row.draggable = true;
      const include = tr(s.included ? "Exclude" : "Include");
      row.innerHTML = `<div class="row">
        <b>⠿ ${s.level ? "H"+s.level : "–"}</b>
        <span class="caption">${esc(s.custom || s.title)}</span><small>${tr("Words",{n:s.words})}</small>
        <button type="button" class="rename" title="${tr("Rename")}"><i class="fas fa-pen"></i></button>
        <button type="button" class="include" title="${include}"><i class="fas fa-eye${s.included ? "" : "-slash"}"></i></button>
        </div><small>${esc(s.snippet.slice(0,100))}</small>`;
      row.classList.toggle("excluded",!s.included);
      const caption = row.querySelector(".caption");
      row.querySelector(".rename").onclick = caption.ondblclick = () => {
        const input = document.createElement("input");
        input.type = "text";
        input.value = s.custom || s.title;
        row.draggable = false;
        caption.replaceWith(input);
        input.onkeydown = event => {
          if (!["Enter","Escape"].includes(event.key)) return;
          event.preventDefault();
          event.stopPropagation();
          if (event.key === "Escape") input.value = s.custom || s.title;
          input.blur();
        };
        input.onblur = () => {
          const value = input.value.trim();
          s.custom = value === s.title ? "" : value;
          caption.textContent = s.custom || s.title;
          input.replaceWith(caption);
          row.draggable = true;
          renderOutput();
        };
        input.focus();
        input.select();
      };
      row.querySelector(".include").onclick = () => {
        s.included = !s.included;
        renderList();
        renderOutput();
      };
      row.ondragstart = event => event.dataTransfer.setData("application/x-wbm-section",String(i));
      row.ondragover = event => {
        event.preventDefault();
        row.classList.add("over");
      };
      row.ondragleave = () => row.classList.remove("over");
      row.ondrop = event => {
        event.preventDefault();
        row.classList.remove("over");
        const from = parseInt(event.dataTransfer.getData("application/x-wbm-section"),10);
        if (!sections[from] || from === i) return;
        const bounds = row.getBoundingClientRect();
        const [moved] = sections.splice(from,1);
        sections.splice(sections.indexOf(s) + Number(event.clientY >= bounds.top + bounds.height/2),0,moved);
        renderList();
        renderOutput();
      };
      list.append(row);
      const next = sections[i+1];
      if (!query && next && s.included && next.included) {
        const merge = document.createElement("button");
        merge.type = "button";
        merge.className = "merge";
        merge.textContent = t("splitMerge");
        merge.onclick = () => {
          s.raw += "\n" + next.raw;
          s.stripped += "\n" + next.raw;
          s.ids.push(...next.ids);
          sections.splice(i+1,1);
          refresh();
        };
        list.append(merge);
      }
    });
  }

  function renderOutput() {
    const selected = sections.filter(s => s.included);
    const config = settings();
    const pages = buildPages(sections,config,journal);
    const same = config.targetDestination === "same";
    const count = deletableIds(sources,sections).length;
    get("count").textContent = t("splitCount",{ total:sections.length, n:pages.length });
    panels[1].hidden = !journal;
    panels[2].hidden = !sources.length;
    panels[3].hidden = !sections.length;
    all(".step").forEach((el,i) => el.disabled = panels[i].hidden);
    get("new-fields").hidden = same;
    get("folderName").hidden = config.folderId !== "__new__";
    const action = get("action");
    action.options[1].textContent = t("splitDelete",{n:count});
    action.options[1].disabled = !count;
    action.options[2].disabled = same;
    if (action.selectedOptions[0]?.disabled) action.value = "keep";
    get("blank").hidden = !pages.some(p => !p.text);
    const typesList = get("types");
    typesList.replaceChildren();
    function typeRow(section, label) {
      const row = document.createElement("div");
      row.className = "row";
      const type = section?.type ?? defaultPageType;
      row.innerHTML = `<span>${esc(label)}</span><select aria-label="${tr("Types")}">${typeOptions}</select>
        ${type === "text" ? '<select aria-label="HTML / Markdown"><option value="1">HTML</option><option value="2">Markdown</option></select>' : ""}`;
      const [picker,format] = row.querySelectorAll("select");
      picker.value = type;
      picker.onchange = () => {
        if (section) section.type = picker.value;
        else {
          defaultPageType = picker.value;
          sections.forEach(s => s.type = defaultPageType);
        }
        renderOutput();
      };
      if (format) {
        format.value = section?.format ?? defaultTextFormat;
        format.onchange = () => {
          if (section) section.format = +format.value;
          else {
            defaultTextFormat = +format.value;
            sections.forEach(s => s.format = defaultTextFormat);
          }
          renderOutput();
        };
      }
      typesList.append(row);
    }
    typeRow(null,t("splitBulk"));
    selected.forEach((s,i) => typeRow(s,pages[i].name));
    const preview = get("preview");
    if (!pages.length) {
      preview.innerHTML = `<p>${tr("Wait")}</p>`;
      return;
    }
    const text = selected.filter(s => s.type === "text");
    const stats = { n:pages.length, words:text.reduce((n,s) => n+s.words,0),
      size:size(text.reduce((n,s) => n+s.bytes,0)) };
    preview.innerHTML = `<div class="bar"><strong>${tr("Preview")}</strong>${button("toggle","")}</div>
      <p>${tr("Stats",stats)}</p>`;
    function toggleLabel() {
      get("toggle").textContent = t(selected.some(s => s.open) ? "collapse" : "expand");
    }
    toggleLabel();
    get("toggle").onclick = () => {
      const open = !selected.some(s => s.open);
      selected.forEach(s => s.open = open);
      renderOutput();
    };
    pages.forEach((page,i) => {
      const s = selected[i];
      const details = document.createElement("details");
      details.style.marginInlineStart = (page.title.level-1)*10 + "px";
      details.innerHTML = `<summary>${i+1}. ${esc(page.name)} · ${tr("Words",{n:page.text ? s.words : 0})}</summary>`;
      details.open = !!s.open;
      details.ontoggle = () => {
        if (!details.isConnected) return;
        s.open = details.open;
        toggleLabel();
        if (!details.open || details.querySelector(".page-preview")) return;
        details.append(pagePreview(page.text?.content ?? tr("Blank")));
      };
      preview.append(details);
    });
  }

  get("source").onchange = event => selectJournal(game.journal.get(event.target.value));
  const drop = get("drop");
  drop.ondragover = event => { event.preventDefault(); drop.classList.add("over"); };
  drop.ondragleave = () => drop.classList.remove("over");
  drop.ondrop = event => {
    event.preventDefault();
    drop.classList.remove("over");
    try {
      const data = JSON.parse(event.dataTransfer.getData("text/plain"));
      const doc = journals.find(j => j.uuid === data.uuid && data.uuid);
      if (data.type === "JournalEntry" && doc) return selectJournal(doc);
    } catch {}
    ui.notifications.warn(t("splitBadSource"));
  };
  all(".step").forEach((el,i) => el.onclick = () => panels[i].scrollIntoView({block:"start"}));
  all(".mode").forEach((el,i) => el.onclick = () => {
    if (mode === modes[i]) return;
    mode = modes[i];
    rebuild();
  });
  all(".level").forEach((el,i) => {
    el.ariaPressed = String(!Array.isArray(saved?.headingLevels) || saved.headingLevels.includes(i+1));
    el.onclick = () => {
      el.ariaPressed = String(el.ariaPressed !== "true");
      rebuild();
    };
  });
  get("customMarker").oninput = get("regexPattern").oninput = get("reset").onclick = rebuild;
  get("removeFirstHeading").onchange = refresh;
  get("filter").oninput = renderList;
  get("namingTemplate").oninput = get("targetDestination").onchange =
    get("folderId").onchange = get("preserveHierarchy").onchange = renderOutput;
  selectJournal(null);

  return async () => {
    if (busy) return;
    if (!available(journal)) return ui.notifications.warn(t("splitBadSource"));
    if (!sections.some(s => s.included)) return ui.notifications.warn(t("splitNone"));
    busy = root.inert = true;
    let target;
    try {
      target = await save({ journal, sources, sections, settings:settings(),
        name:get("name").value.trim() || t("splitDefault",{name:journal.name}),
        folderName:get("folderName").value.trim(), action:get("action").value, progress:get("progress") });
    } catch (error) {
      console.error(error);
      ui.notifications.error(error.message === t("splitChanged") ? error.message : t("splitError"));
    } finally {
      busy = root.inert = false;
      get("progress").hidden = true;
    }
    if (target?.pages) {
      await dialog.close();
      target.sheet?.render(true);
    }
  };
}

export async function splitJournal() {
  if (active) {
    active.bringToFront();
    return active;
  }
  if (busy) return;
  if (!game.journal?.contents.some(available)) {
    ui.notifications.warn(t("noJournals"));
    return;
  }
  let commit;
  const dialog = new foundry.applications.api.DialogV2({
    window: { title: t("splitTitle"), icon: "fas fa-scissors", resizable: true },
    position: { width: Math.min(1140,innerWidth*.9), height: Math.min(800,innerHeight*.86) },
    modal: false, form: { closeOnSubmit: false }, content: "<div></div>",
    buttons: [
      { action: "apply", label: t("splitRun"), icon: "fas fa-scissors", default: true, callback: () => commit() },
      { action: "cancel", label: t("close"), callback: () => dialog.close() }
    ]
  });
  active = dialog;
  dialog.addEventListener("render", () => { commit = mount(dialog); });
  dialog.addEventListener("close", () => { active = null; });
  try {
    await dialog.render({ force: true });
    return dialog;
  } catch (error) {
    active = null;
    throw error;
  }
}
