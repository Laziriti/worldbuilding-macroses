import { label, text, fail, button, field, select, option, input, confirm, status, tick } from "./studio-ui.mjs";
import { encodeMask, decodeMask, applyMask } from "./studio-mask.mjs";

const LIB = "nativeLevelStudioLibrary3", MASK = "nativeLevelStudioMask3";
const safeName = value => String(value).replace(/[\/\\:*?"<>|#%\u0000-\u001f]/g, "_").trim();
const matches = (w, h, x, y) => Math.abs(1 - x * h / (y * w)) <= 0.001;
const journal = () => game.journal?.contents.find(j => j.getFlag("world", LIB));
const entries = () => (journal()?.pages.contents ?? []).filter(p => p.getFlag("world", MASK))
  .sort((a, b) => a.name.localeCompare(b.name));

function libraryHTML({ name = "", applyMode = "replace" } = {}) {
  return `<div class="nls-row">${select("template", "")}${button("refresh")}
    ${select("applyMode", ["replace", "addMask", "subtract"].map(k =>
      option(k === "addMask" ? "add" : k, text(k), applyMode)).join(""))}${button("apply")}</div>
    <div class="nls-row">${field("maskName", name, 'type="text" maxlength="120"')}
    ${["saveMask","deleteMask","exportJSON","importJSON"].map(button).join("")}</div>
    <p class="nls-info"></p><p>${label("libraryHelp")}</p>`;
}

async function saveMask(record) {
  if (!game.journal) fail("unavailable");
  const { name } = record;
  const book = journal() ?? await getDocumentClass("JournalEntry").create({
    name: text("book"), ownership: { default: 0 },
    flags: { world: { [LIB]: { version: 1, createdAt: new Date().toISOString() } } }
  }, { renderSheet: false });
  if (!book) fail("unavailable");
  const page = entries().find(p => p.name.toLocaleLowerCase() === name.toLocaleLowerCase());
  if (page) {
    if (!await confirm("overwrite", { name })) return;
    await page.update({ name, [`flags.world.${MASK}`]: record });
    return page;
  }
  const [created] = await book.createEmbeddedDocuments("JournalEntryPage", [{
    name, type: "text", text: { content: `<p>${label("page")}</p>`, format: 1 },
    flags: { world: { [MASK]: record } }
  }]);
  return created;
}

function library({ root, prefs, remember, command, task, action, w, h, ready, selection, alive, edit, sceneID, levelID, sourceSrc }) {
  const list = input(root, "template"), name = input(root, "maskName"), mode = input(root, "applyMode");
  const selected = () => entries().find(p => p.id === list.value);
  function info() {
    const record = selected()?.getFlag("world", MASK);
    root.querySelector(".nls-info").textContent = record ? text("maskInfo", {
      w: record.width, h: record.height, time: record.savedAt ? new Date(record.savedAt).toLocaleString() : "—"
    }) : "";
  }
  function refresh(id = list.value) {
    const pages = entries();
    list.replaceChildren(new Option(text(pages.length ? "choose" : "empty"), ""),
      ...pages.map(p => new Option(p.name, p.id)));
    list.value = pages.some(p => p.id === id) ? id : "";
    info();
  }
  refresh(prefs.library?.selected ?? "");
  command("refresh", () => refresh());
  name.oninput = () => remember("library.name", name.value);
  mode.onchange = () => remember("library.applyMode", mode.value);
  list.onchange = () => {
    remember("library.selected", list.value);
    if (selected()) {
      name.value = selected().name;
      name.oninput();
    }
    info();
  };
  async function apply(record, method) {
    ready();
    const decoded = decodeMask(record);
    if (!matches(decoded.width, decoded.height, w, h) &&
        !await confirm("stretch", { width: decoded.width, height: decoded.height, w, h })) return false;
    if (!alive()) return false;
    edit(mask => applyMask(mask, w, h, decoded, method));
    return true;
  }
  action("apply", async () => {
    const page = selected();
    if (!page) fail("choose");
    if (await apply(page.getFlag("world", MASK), mode.value)) status(root, text("applied", { name: page.name }));
  });
  action("saveMask", async () => {
    ready();
    const title = name.value.trim();
    if (!title || title.length > 120) fail("needMask");
    await tick();
    const record = encodeMask(selection().mask, w, h, title);
    record.sourceHint = { scene: sceneID, level: levelID, source: sourceSrc };
    const page = await saveMask(record);
    if (!page || !alive()) return;
    refresh(page.id);
    list.onchange();
    status(root, text("saved", { name: title }));
  });
  action("deleteMask", async () => {
    const page = selected();
    if (!page) fail("choose");
    if (!await confirm("deleteConfirm", { name: page.name }) || !alive()) return;
    await page.delete();
    refresh("");
    remember("library.selected", "");
    status(root, text("deleted"));
  });
  action("exportJSON", () => {
    ready();
    const title = name.value.trim() || text("mask");
    const record = encodeMask(selection().mask, w, h, title);
    const url = URL.createObjectURL(new Blob([JSON.stringify(record)], { type: "application/json" }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `${safeName(title) || "mask"}.nls-mask.json`;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  });
  const picker = document.createElement("input");
  picker.type = "file";
  picker.accept = ".json,application/json";
  command("importJSON", () => { picker.value = ""; picker.click(); });
  picker.onchange = () => task(async () => {
    const file = picker.files[0];
    if (!file) return;
    if (file.size > 26 * 1024 ** 2) fail("invalidMask");
    let record;
    try { record = JSON.parse(await file.text()); } catch { fail("invalidMask"); }
    if (!await apply(record, "replace")) return;
    name.value = String(record.name || file.name).slice(0, 120);
    name.oninput();
    status(root, text("imported"));
  });
}

export { libraryHTML, library, safeName, matches };
