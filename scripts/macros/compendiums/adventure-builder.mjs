import { t } from "../../shared/core/i18n.mjs";
import { collections } from "../../shared/roll-table/sources.mjs";
import {
  builderPack, builderSource, buildChapter, checkChapterFiles, saveChapter
} from "../../shared/compendiums/adventure-builder.mjs";

const esc = value => foundry.utils.escapeHTML(String(value));
const label = (key, data) => esc(t("ab_" + key, data));
const title = doc => esc(t("qrt_" + (doc.documentName === "Folder" ? doc.type : doc.documentName))) + " · " + esc(doc.name);
const packLabel = pack => esc(pack.metadata.label + " · " + pack.collection);

function content(packs) {
  return `<div class="wb-builder">
    <fieldset>
      <div class="ab-line">
        <label>${label("name")}<input type="text" name="chapter"></label>
        <label>${esc(t("unpack_pack"))}<select name="pack">
          <option value="">${label("choose")}</option>
          ${packs.map(pack => `<option value="${esc(pack.collection)}">${packLabel(pack)}</option>`).join("")}
        </select></label>
      </div>
      <div class="ab-drop"><i class="fas fa-folder-plus"></i> ${label("drop")}</div>
      <div class="ab-sources"></div>
      <button type="button" name="analyze" disabled>${label("analyze")}</button>
      <section hidden>
        <div class="ab-preview"></div>
        <p>${label("hint")}</p>
        <div class="ab-check"></div>
        <div class="ab-line">
          <button type="button" name="check">${label("check")}</button>
          <button type="button" name="save"><i class="fas fa-box"></i>${label("save")}</button>
        </div>
      </section>
    </fieldset>
    <div role="status"></div>
    <button type="button" name="stop" hidden>${esc(t("budget_stop"))}</button>
  </div>`;
}

function list(key, values, format = esc, open = false) {
  const rows = Array.from(values, format);
  return rows.length ? `<details ${open ? "open" : ""}><summary>${label(key)} (${rows.length})</summary>
    <div>${rows.map(row => `<div>${row}</div>`).join("")}</div></details>` : "";
}

function preview(plan) {
  const { documents, data, missing, external, excluded, files, patterns } = plan;
  const rows = [...documents.values()];
  const linked = rows.filter(row => row.via);
  const toggle = (doc, checked) => `<label><input type="checkbox" value="${esc(doc.uuid)}"
    ${checked ? "checked" : ""}>${title(doc)}</label>`;
  const counts = Object.entries(collections).filter(([, key]) => data[key])
    .map(([type, key]) => esc(t("qrt_" + type)) + " × " + data[key].length);
  return `<strong>${label("summary", { total: rows.length, folders: data.folders.length })}</strong>
    <div>${counts.join(" · ")}</div>
    ${list("manual", rows.filter(row => !row.via), row => title(row.doc))}
    ${list("linked", linked, row => toggle(row.doc, true) + `<small> ← ${title(row.via)}</small>`, true)}
    ${list("excluded", excluded.values(), doc => toggle(doc, false), true)}
    ${list("missing", missing, esc, true)}
    ${list("external", external)}
    ${list("world", files.filter(path => path.startsWith("worlds/")), esc, true)}
    ${list("files", files)}
    ${list("patterns", patterns)}`;
}

function bind(dialog, Dialog, owner) {
  const root = dialog.element.querySelector(".wb-builder");
  const find = selector => root.querySelector(selector);
  const field = name => find(`[name="${name}"]`);
  const status = find("[role=status]"), zone = find(".ab-drop");
  const sources = new Map(), omit = new Set();
  let plan, controller, closed = false;
  dialog.addEventListener("close", () => { closed = true; controller?.abort(); }, { once: true });

  function reset() {
    plan = null;
    status.textContent = "";
    find("section").hidden = true;
    find(".ab-preview").replaceChildren();
    find(".ab-check").replaceChildren();
    field("analyze").disabled = !sources.size || !field("pack").value;
    find(".ab-sources").innerHTML = Array.from(sources.values(), doc =>
      `<button type="button" data-remove="${esc(doc.uuid)}" title="${esc(t("qrt_remove", { name: doc.name }))}">
        <i class="fas ${doc.documentName === "Folder" ? "fa-folder" : "fa-file"}"></i>
        ${title(doc)} <i class="fas fa-times"></i></button>`).join("");
    dialog.setPosition({ height: "auto" });
  }

  function analyze() {
    reset();
    try {
      const pack = game.packs.get(field("pack").value);
      if (!builderPack(game, pack, owner)) throw Error(t("ab_unavailable"));
      plan = buildChapter({ world: game, pack, sources: [...sources.values()], omit, origin: location.origin });
      if (!plan.documents.size) throw Error(t("ab_empty"));
      find(".ab-preview").innerHTML = preview(plan);
      find("section").hidden = false;
      field("check").disabled = !plan.files.length;
      field("save").disabled = !pack.metadata.system && Boolean(plan.data.actors || plan.data.items);
      if (field("save").disabled) status.textContent = t("ab_system");
      dialog.setPosition({ height: "auto" });
    } catch (error) {
      status.textContent = error.message;
    }
  }

  field("pack").onchange = reset;
  field("analyze").onclick = analyze;
  find(".ab-sources").onclick = event => {
    const button = event.target.closest("[data-remove]");
    if (!button) return;
    sources.delete(button.dataset.remove);
    omit.clear();
    reset();
  };
  find(".ab-preview").onchange = ({ target }) => {
    if (target.checked) omit.delete(target.value);
    else omit.add(target.value);
    analyze();
  };
  zone.ondragover = event => event.preventDefault();
  zone.ondrop = event => {
    event.preventDefault();
    event.stopPropagation();
    if (find("fieldset").disabled) return;
    try {
      const { uuid, type, id } = JSON.parse(event.dataTransfer.getData("text/plain"));
      const doc = uuid ? foundry.utils.fromUuidSync(uuid) : type === "Folder"
        ? game.folders.get(id) : game[collections[type]]?.get(id);
      if (!builderSource(game, doc)) throw Error();
      if (!sources.size && !field("chapter").value) field("chapter").value = doc.name;
      sources.set(doc.uuid, doc);
      omit.clear();
      reset();
    } catch {
      status.textContent = t("ab_invalid");
    }
  };

  async function run(action) {
    const controls = find("fieldset");
    if (controls.disabled || !plan) return;
    controls.disabled = true;
    status.textContent = "";
    try {
      await action();
    } catch (error) {
      status.textContent = controller?.signal.aborted ? t("budget_stopped") : error.message;
    } finally {
      controls.disabled = false;
      controller = null;
      field("stop").hidden = true;
      if (!closed) dialog.setPosition({ height: "auto" });
    }
  }
  field("stop").onclick = () => controller?.abort();
  field("check").onclick = () => run(async () => {
    controller = new AbortController();
    field("stop").hidden = false;
    find(".ab-check").replaceChildren();
    const { missing, unknown } = await checkChapterFiles({
      files: plan.files, route: path => foundry.utils.getRoute(path), signal: controller.signal,
      progress: (done, count) => { status.textContent = done + " / " + count; }
    });
    find(".ab-check").innerHTML = list("absent", missing, esc, true) + list("unknown", unknown, esc, true);
    status.textContent = t("ab_checked", { count: plan.files.length - missing.length - unknown.length });
  });
  field("save").onclick = () => run(async () => {
    const name = field("chapter").value.trim();
    if (!name) throw Error(t("ab_empty"));
    const ok = await Dialog.confirm({
      window: { title: t("ab_save") },
      content: `<strong>${esc(name)}</strong><p>${packLabel(plan.pack)}</p>
        <p>${label("confirm", { count: plan.documents.size, missing: plan.missing.size,
          excluded: plan.excluded.size, external: plan.external.size })}</p>`,
      yes: { default: false }, no: { default: true }, rejectClose: false
    });
    if (!ok || closed) return;
    const result = await saveChapter({ world: game, owner, plan, name });
    ui.notifications.info(label("done", { name: result.name }));
    await dialog.close();
  });
}

export async function adventureBuilder() {
  const Dialog = globalThis.foundry?.applications?.api?.DialogV2;
  const world = globalThis.game;
  const owner = globalThis.CONST?.DOCUMENT_OWNERSHIP_LEVELS?.OWNER;
  const packs = world?.user?.isGM && world.packs && world.folders
    ? [...world.packs.values()].filter(pack => builderPack(world, pack, owner)) : [];
  if (!Dialog || !packs.length) {
    globalThis.ui?.notifications?.warn(t("ab_unavailable"));
    return null;
  }
  const dialog = new Dialog({
    position: { width: Math.min(780, window.innerWidth - 24) },
    window: { title: t("ab_title"), icon: "fas fa-box-archive", resizable: true },
    content: content(packs), buttons: [{ action: "close", label: t("close") }]
  });
  dialog.addEventListener("render", () => bind(dialog, Dialog, owner), { once: true });
  await dialog.render({ force: true });
  return dialog;
}
