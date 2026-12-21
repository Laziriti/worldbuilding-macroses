import { t } from "../../shared/core/i18n.mjs";
import { msg, header, readJSON, validateSnapshot, scanTree, duplicates, compareTrees } from "../../shared/assets/asset-tree.mjs";
import { buildPlan, validatePlan, executePlan } from "../../shared/assets/asset-plan.mjs";

const esc = value => foundry.utils.escapeHTML(String(value ?? ""));
const label = (key, data) => esc(msg(key, data));
const pickerClass = () => foundry.applications.apps?.FilePicker?.implementation ?? globalThis.FilePicker;
const lock = "__worldAssetRelinkerRunning";

function download(data, prefix) {
  const name = `${prefix}-${game.world.id}-${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
  const text = JSON.stringify(data, null, 2);
  const type = "application/octet-stream";
  const save = foundry.utils.saveDataToFile ?? globalThis.saveDataToFile;
  if (save) return save(text, type, name);
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.hidden = true;
  document.body.append(link);
  link.click();
  setTimeout(() => {
    link.remove();
    URL.revokeObjectURL(url);
  }, 60000);
}

function ask(title, content, buttons, render) {
  return foundry.applications.api.DialogV2.wait({
    window: { title: msg(title) }, position: { width: 820 },
    content: `<div class="wb-relink">${content}</div>`,
    buttons, rejectClose: false, modal: !render, render
  });
}

const cancel = () => ({ action: "cancel", label: t("cancel"), default: true, callback: () => null });
const button = action => ({ action, label: msg(action), callback: () => action });
const confirm = async (title, content, action) => await ask(title, content, [button(action), cancel()]) === action;
const message = (title, content) => ask(title, content, [
  { action: "close", label: t("close"), default: true, callback: () => true }
]);

function details(key, rows, format = String) {
  if (!rows.length) return "";
  return `<details><summary>${label(key)} (${rows.length})</summary>
    <pre>${esc(rows.slice(0, 100).map(format).join("\n\n"))}</pre>
    ${rows.length > 100 ? label("more") : ""}</details>`;
}

const duplicateText = group => group.name + "\n  " + group.paths.join("\n  ");
const stats = values => `<ul>${Object.entries(values).map(([key, count]) =>
  `<li>${label(key)} <b>${count}</b></li>`).join("")}</ul>`;

function bindPicker(_event, dialog) {
  const browse = dialog.element.querySelector("[data-browse-folder]");
  const input = dialog.element.querySelector('[name="root"]');
  browse.onclick = event => {
    event.preventDefault();
    const Picker = pickerClass();
    if (!Picker) return ui.notifications.error(msg("noPicker"));
    const picker = new Picker({
      type: "folder", activeSource: "data", current: input.value.trim(),
      callback(path) {
        if (picker.activeSource !== "data") return ui.notifications.warn(msg("dataOnly"));
        input.value = path;
        input.dispatchEvent(new Event("change", { bubbles: true }));
      }
    });
    picker.render({ force: true });
  };
}

function form() {
  const actions = ["snapshot", "migrate", "rollback"].map(action => ({
    ...button(action),
    callback(_event, btn) {
      const field = name => btn.form.elements.namedItem(name);
      return { action, root: field("root").value.trim(), file: field("jsonFile").files[0],
        includeSettings: field("settings").checked };
    }
  }));
  return ask("title", `
    <section>
      <label>${label("folder")}<input type="text" name="root" autocomplete="off" placeholder="worlds/my-world/assets"></label>
      <button type="button" data-browse-folder><i class="fas fa-folder-open"></i> ${label("browse")}</button>
      <p>${label("folderHelp")}</p>
    </section>
    <section>
      <label>${label("json")}<input type="file" name="jsonFile" accept=".json,application/json"></label>
      <p>${label("jsonHelp")}</p>
    </section>
    <section>
      <label><input type="checkbox" name="settings" checked> ${label("settings")}</label>
      <p>${label("settingsHelp")}</p>
    </section>
    <aside>${label("rules")}</aside>`,
    [...actions, { ...cancel(), label: t("close") }], bindPicker);
}

async function snapshot(root) {
  const tree = await scanTree(root, pickerClass());
  const data = { ...header("snapshot"), foundryVersion: game.version, source: "data",
    ...tree, duplicates: duplicates(tree.files) };
  await download(data, "asset-tree");
  await message("saved", `<code>${esc(tree.root)}</code>
    ${stats({ folders: tree.directories.length, files: tree.files.length })}
    ${data.duplicates.length ? `<aside>${label("duplicateHint")}</aside>` : label("unique")}
    ${details("originalDuplicates", data.duplicates, duplicateText)}
    <p>${label("next")}</p>`);
  return data;
}

function short(value) {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  return text.length > 700 ? text.slice(0, 700) + " …" : text;
}

function preview(plan, reverse = false) {
  const rows = plan.tasks.flatMap(task => task.kind === "setting" ? [{ name: task.key, change: task }]
    : task.changes.map(change => ({ name: `${task.name}\n${task.uuid} · ${change.field}`, change })));
  return details("changes", rows, ({ name, change }) => {
    const [before, after] = reverse ? [change.after, change.before] : [change.before, change.after];
    return `${name}\n${msg("before")} ${short(before)}\n${msg("after")} ${short(after)}`;
  });
}

async function run(plan, reverse, liveDocuments) {
  const result = await executePlan(plan, reverse, liveDocuments);
  await download(result, "asset-" + result.operation + "-report");
  await message("result", stats({ updated: result.updated.length, alreadyCorrect: result.alreadyCorrect.length,
    conflicts: result.conflicts.length, errors: result.errors.length })
    + details("conflicts", result.conflicts, row => [row.target, row.reason, row.fields?.join(", ")].join("\n"))
    + details("errors", result.errors, row => row.target + "\n" + row.message)
    + `<aside>${label("reportHelp")}</aside>`);
  return result;
}

async function migrate({ root, file, includeSettings }) {
  const oldTree = validateSnapshot(await readJSON(file, "snapshot"));
  if (oldTree.worldId !== game.world.id && !await confirm("otherWorld",
    label("otherHelp", { old: oldTree.worldId, current: game.world.id }), "proceed")) return null;
  const tree = await scanTree(root, pickerClass());
  const comparison = compareTrees(oldTree, tree);
  ui.notifications.info(msg("search"));
  const { plan, liveDocuments } = await buildPlan(oldTree, tree, comparison, includeSettings);
  const { mapping, unchanged, missing, ambiguous, originalDuplicates, newDuplicates } = comparison;
  const report = `<section><h3>${label("comparison")}</h3>
    <code>${esc(oldTree.root)} → ${esc(tree.root)}</code>
    ${stats({ oldFiles: oldTree.files.length, files: tree.files.length, moved: mapping.length,
      unchanged: unchanged.length, missing: missing.length, ambiguous: ambiguous.length })}</section>
    <section><h3>${label("dry")}</h3>
    ${stats({ scanned: plan.scannedDocuments, tasks: plan.tasks.length, scanErrors: plan.scanErrors.length })}</section>
    ${ambiguous.length ? `<aside>${label("duplicateHint")}</aside>` : ""}
    ${plan.scanErrors.length ? `<aside>${label("blocked")}</aside>` : ""}
    ${details("originalDuplicates", originalDuplicates, duplicateText)}
    ${details("newDuplicates", newDuplicates, duplicateText)}
    ${details("missing", missing)}
    ${details("ambiguous", ambiguous, row => row.oldPath + "\n→ " + (row.candidates.join("\n") || "—"))}
    ${details("mapping", mapping, row => row.from + "\n→ " + row.to)}
    ${preview(plan)}
    ${details("warnings", plan.warnings)}
    ${details("scanErrors", plan.scanErrors, row => (row.uuid ?? row.setting) + "\n" + row.message)}
    <aside>${label("privacy")}</aside>`;
  const buttons = [{ ...button("save"), default: true }, { ...cancel(), default: false }];
  if (plan.tasks.length && !plan.scanErrors.length) buttons.unshift(button("apply"));
  const choice = await ask("review", report, buttons);
  if (!["apply", "save"].includes(choice)) return null;
  await download(plan, "asset-relink-plan");
  if (choice === "save") {
    ui.notifications.info(msg("planSaved"));
    return plan;
  }
  if (!await confirm("write", `<aside>${label("backup", { count: plan.tasks.length })}</aside>`, "accept")) return null;
  return run(plan, false, liveDocuments);
}

async function rollback(file) {
  const plan = await readJSON(file, "plan");
  validatePlan(plan);
  if (!await confirm("rollback", `<aside>${label("restoreHelp", { date: plan.createdAt, count: plan.tasks.length })}</aside>
    ${preview(plan, true)}`, "restore")) return null;
  return run(plan, true);
}

export async function changeFolderStructure() {
  if (!globalThis.game?.user?.isGM) {
    ui.notifications.error(msg("gm"));
    return null;
  }
  if (globalThis[lock]) {
    ui.notifications.warn(msg("busy"));
    return null;
  }
  globalThis[lock] = true;
  try {
    if (!game.world?.id || !game.collections) throw Error(msg("world"));
    const input = await form();
    if (input?.action === "snapshot") return await snapshot(input.root);
    if (input?.action === "migrate") return await migrate(input);
    if (input?.action === "rollback") return await rollback(input.file);
    return null;
  } catch (error) {
    console.error("World Asset Relinker |", error);
    ui.notifications.error(esc(error.message ?? error));
    await message("error", `<aside>${esc(error.message ?? error)}</aside><p>${label("failure")}</p>`);
    return null;
  } finally {
    delete globalThis[lock];
  }
}
