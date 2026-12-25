import { planAdventure, prepareAdventure } from "../../shared/compendiums/adventure-plan.mjs";
import { adventureReport, checkTargets, msg, writable, writeAdventure } from "../../shared/compendiums/adventure-write.mjs";

const esc = value => foundry.utils.escapeHTML(String(value));
const label = key => esc(msg(key));
const option = (id, name) => `<option value="${esc(id)}">${esc(name)}</option>`;
const packName = pack => pack.metadata.label + " · " + pack.collection;
const choices = packs => packs.map(p => option(p.collection, packName(p))).join("");

function bind(dialog, sources, Dialog) {
  const root = dialog.element.querySelector(".wb-unpack");
  root.innerHTML = `<fieldset>
    <div class="au-source">
      <label>${label("pack")}<select name="source">${choices(sources)}</select></label>
      <label>${label("adventure")}<select name="adventure"></select></label>
      <button type="button" name="load">${label("load")}</button>
    </div>
    <section hidden>
      <div class="au-about"><img alt=""><div><strong></strong><div class="au-description"></div></div></div>
      <div class="au-options">
        <button type="button" name="all">${label("all")}</button>
        <button type="button" name="none">${label("none")}</button>
        <label>${label("dependencies")}<select name="mode">
          ${["linked", "full", "only"].map(key => option(key, msg(key))).join("")}
        </select></label>
      </div>
      <div class="au-rows"></div>
      <div class="au-summary"></div>
      <div class="au-notes"></div>
      <button type="button" name="write"><i class="fas fa-box-open"></i>${label("write")}</button>
    </section>
  </fieldset>
  <div role="status"></div>
  <button type="button" name="report" hidden>${label("report")}</button>
  <button type="button" name="stop" hidden>${label("stop")}</button>`;
  const find = selector => root.querySelector(selector);
  const get = name => find(`[name="${name}"]`);
  const status = text => { find('[role="status"]').textContent = text; };
  const labels = new Map(), controls = new Map();
  const owner = CONST.DOCUMENT_OWNERSHIP_LEVELS.OWNER;
  let adventure, model, plan, closed = false, stopped = false;
  dialog.addEventListener("close", () => { closed = true; }, { once: true });
  get("stop").onclick = () => { stopped = true; get("stop").disabled = true; };

  async function run(task) {
    find("fieldset").disabled = true;
    status(msg("reading"));
    try { await task(); }
    catch (error) {
      console.error(error);
      status(error.message || String(error));
    } finally {
      find("fieldset").disabled = false;
      get("stop").hidden = true;
    }
  }

  function reset() {
    get("report").hidden = true;
    get("report").onclick = null;
    find("section").hidden = true;
    adventure = model = plan = null;
    controls.clear();
    find(".au-rows").replaceChildren();
    status("");
  }

  function source() {
    const pack = game.packs.get(get("source").value);
    if (!game.user.isGM || !pack?.visible || pack.documentName !== "Adventure") throw new Error(msg("unavailable"));
    return pack;
  }

  async function readIndex() {
    reset();
    get("load").disabled = true;
    get("adventure").replaceChildren();
    const entries = [...(await source().getIndex()).values()].sort((a, b) => a.name.localeCompare(b.name));
    get("adventure").innerHTML = entries.map(e => option(e._id, e.name + " · " + e._id)).join("");
    get("load").disabled = !entries.length;
    status(msg(entries.length ? "choose" : "empty"));
  }

  function preview() {
    const types = [...controls].filter(([, c]) => c.check.checked).map(([type]) => type);
    plan = planAdventure(model, types, get("mode").value, CONST.FOLDER_MAX_DEPTH - 1);
    for (const [type, control] of controls) {
      const group = plan.plans.find(p => p.type === type);
      control.count.textContent = (group?.rows.length ?? 0) + " / " + model.groups.get(type).length;
      control.target.disabled = !group;
      control.check.indeterminate = !!group && !control.check.checked;
      control.row.classList.toggle("included", !!group);
    }
    const folders = plan.plans.reduce((sum, group) => sum + group.folders.size, 0);
    find(".au-summary").textContent = msg("summary", { total: plan.total, packs: plan.plans.length, folders });
    const describe = id => {
      const name = model.index.get(id)?.source.name;
      return name ? name + " (" + id + ")" : id;
    };
    const details = (key, values) => values.length ? `<details><summary>${esc(msg(key, { count: values.length }))}</summary>
      <div>${esc(values.map(describe).join(", "))}</div></details>` : "";
    find(".au-notes").innerHTML = [
      model.combats ? `<div>${esc(msg("combats", { count: model.combats }))}</div>` : "",
      details("missing", [...plan.missing]), details("adjusted", plan.adjusted),
      details("world", [...plan.world]), label("hint")
    ].filter(Boolean).join("");
    get("write").disabled = !plan.total;
  }

  async function load() {
    reset();
    adventure = await source().getDocument(get("adventure").value);
    if (!adventure) throw new Error(msg("unavailable"));
    // Use Foundry's data preparation (including macro approval rules), never import into the world.
    model = prepareAdventure(await adventure.prepareImport({ importFields: ["all"] }));
    const image = find(".au-about img");
    image.hidden = !adventure.img;
    if (adventure.img) image.src = adventure.img;
    find(".au-about strong").textContent = adventure.name;
    const template = document.createElement("template");
    template.innerHTML = adventure.caption || adventure.description || "";
    find(".au-description").textContent = template.content.textContent.trim();
    const packs = [...game.packs.values()];
    for (const type of model.groups.keys()) {
      const title = game.i18n.localize(CONFIG[type].documentClass.metadata.labelPlural);
      labels.set(type, title);
      const row = document.createElement("div");
      row.innerHTML = `<label><input type="checkbox" checked>${esc(title)}</label><output></output>
        <select aria-label="${esc(title)}">${option("", msg("new", { type: title }))}
        ${choices(packs.filter(pack => writable(pack, type, owner)))}</select>`;
      find(".au-rows").append(row);
      controls.set(type, { row, check: row.querySelector("input"), count: row.querySelector("output"),
        target: row.querySelector("select") });
    }
    find("section").hidden = false;
    preview();
    status(model.groups.size ? "" : msg("noContent"));
    dialog.setPosition?.({ height: "auto", top: Math.max(12, (window.innerHeight - root.scrollHeight - 130) / 2) });
  }

  async function write() {
    source();
    const destinations = new Map([...controls].map(([type, c]) => [type, c.target.value]));
    const jobs = await checkTargets(plan, { packs: game.packs, adventure, destinations, labels, owner });
    const list = jobs.map(job => `<li>${esc(labels.get(job.type))} (${job.rows.length}) →
      ${esc(job.pack ? packName(job.pack) : job.metadata.label)}</li>`).join("");
    status("");
    if (closed || !await Dialog.confirm({
      window: { title: msg("write") },
      content: `<strong>${esc(adventure.name)}</strong><ul>${list}</ul>
        <p>${esc(msg("confirm", { count: plan.missing.size }))}</p>`,
      yes: { default: false }, no: { default: true }, rejectClose: false
    })) return;
    stopped = false;
    get("stop").hidden = get("stop").disabled = false;
    let done = 0;
    const total = plan.total;
    const confirmed = new Set();
    const snapshot = plan;
    get("report").hidden = true;
    status(msg("creating"));
    try {
      await writeAdventure(jobs, {
        adventure, owner, confirmed, Folder: foundry.documents.Folder.implementation,
        createPack: data => foundry.documents.collections.CompendiumCollection.createCompendium(data),
        running: () => !closed && !stopped && game.user.isGM,
        progress: (count, pack) => { done = count; status(msg("progress", { done, total, pack })); }
      });
      status(msg("success", { done, packs: jobs.length }));
      get("write").disabled = true;
    } catch (error) {
      throw new Error(msg("partial", { done, total, error: error.message }), { cause: error });
    } finally {
      get("report").hidden = false;
      get("report").onclick = () => {
        const report = adventureReport(adventure, jobs, snapshot, model.combats, confirmed);
        foundry.utils.saveDataToFile(JSON.stringify(report, null, 2), "application/json", "unpack-" + adventure.id + ".json");
      };
    }
  }

  get("source").onchange = () => run(readIndex);
  get("adventure").onchange = reset;
  get("load").onclick = () => run(load);
  get("write").onclick = () => run(write);
  get("mode").onchange = preview;
  find(".au-rows").onchange = preview;
  for (const key of ["all", "none"]) get(key).onclick = () => {
    for (const { check } of controls.values()) check.checked = key === "all";
    preview();
  };
  return run(readIndex);
}

export async function unpackAdventure() {
  const Dialog = globalThis.foundry?.applications?.api?.DialogV2;
  const sources = globalThis.game?.user?.isGM && game.packs
    ? [...game.packs.values()].filter(p => p.visible && p.documentName === "Adventure") : [];
  if (!Dialog || !sources.length) {
    globalThis.ui?.notifications?.warn(msg("unavailable"));
    return null;
  }
  const dialog = new Dialog({
    window: { title: msg("title"), icon: "fas fa-box-open", resizable: true },
    position: { width: Math.min(850, window.innerWidth - 24), height: "auto" },
    content: '<div class="wb-unpack"></div>',
    buttons: [{ action: "close", label: msg("close") }]
  });
  dialog.addEventListener("render", () => bind(dialog, sources, Dialog), { once: true });
  await dialog.render({ force: true });
  return dialog;
}
