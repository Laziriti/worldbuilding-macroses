import { t } from "../core/i18n.mjs";

const FLAG = "nativeLevelStudio";
const PREF = "nativeLevelStudioPreferences3";
const text = (key, data) => t("nls_" + key, data);
const esc = value => foundry.utils.escapeHTML(String(value ?? ""));
const label = (key, data) => esc(text(key, data));
const tick = () => new Promise(resolve => setTimeout(resolve, 0));
const fail = (key, data) => { throw Error(text(key, data)); };
const levels = scene => [...(scene?.levels?.contents ?? [])].sort((a, b) =>
  (a.elevation?.bottom ?? 0) - (b.elevation?.bottom ?? 0) || a.sort - b.sort);
const backup = level => level.getFlag("world", FLAG) ?? {};
const button = key => `<button type="button" data-cmd="${key}">${label(key)}</button>`;
const check = (key, value) => `<label><input type="checkbox" name="${key}" ${value ? "checked" : ""}>${label(key)}</label>`;
const field = (key, value, attrs = 'type="text"') =>
  `<label>${label(key)}<input name="${key}" ${attrs} value="${esc(value)}"></label>`;
const option = (id, name, selected) => `<option value="${esc(id)}" ${id === selected ? "selected" : ""}>${esc(name)}</option>`;
const select = (key, options) => `<label>${label(key)}<select name="${key}">${options}</select></label>`;
const input = (root, key) => root.querySelector(`[name="${key}"]`);
const status = (root, message) => { root.querySelector(".nls-status").textContent = message; };
const confirm = (key, data) => foundry.applications.api.DialogV2.confirm({
  window: { title: label("title") }, content: `<p>${label(key, data)}</p>`, rejectClose: false
});

function number(value, key, min = -Infinity, max = Infinity) {
  const n = Number(value);
  if (!String(value).trim() || !Number.isFinite(n) || n < min || n > max) fail("invalid", { field: text(key) });
  return n;
}

async function run(root, operation) {
  if (root.dataset.busy) return;
  root.dataset.busy = "1";
  const controls = [...root.querySelectorAll("button:enabled,input:enabled,select:enabled")];
  controls.forEach(el => { el.disabled = true; });
  try {
    await operation();
  } catch (error) {
    console.error("Native Level Studio", error);
    status(root, error.message);
    ui.notifications.error(esc(error.message));
  } finally {
    delete root.dataset.busy;
    controls.forEach(el => { el.disabled = false; });
  }
}

function session() {
  const user = game.user;
  const prefs = foundry.utils.deepClone(user.getFlag("world", PREF) ?? {});
  let timer, pending = {}, queue = Promise.resolve(), warned = false;
  function remember(path, value) {
    foundry.utils.setProperty(prefs, path, value);
    pending[`flags.world.${PREF}.${path}`] = value;
    clearTimeout(timer);
    timer = setTimeout(flush, 450);
  }
  function flush() {
    clearTimeout(timer);
    if (!Object.keys(pending).length) return;
    const patch = pending;
    pending = {};
    queue = queue.then(() => user.update(patch)).catch(error => {
      console.error(error);
      if (!warned) ui.notifications.warn(label("prefsError"));
      warned = true;
    });
  }
  async function panel(title, content, width, bind, height) {
    const dialog = new foundry.applications.api.DialogV2({
      window: { title: esc(title), resizable: true },
      position: { width: Math.min(width, innerWidth - 24), height: height ? Math.min(height, innerHeight - 24) : "auto" },
      content: `<div class="wb-nls">${content}<div class="nls-status" role="status"></div></div>`,
      buttons: [{ action: "close", label: label("close"), icon: "fas fa-times" }]
    });
    dialog.addEventListener("close", flush);
    dialog.addEventListener("render", () => {
      const root = dialog.element.querySelector(".wb-nls");
      if (!root || root.dataset.bound) return;
      root.dataset.bound = "1";
      const command = (key, fn) => { root.querySelector(`[data-cmd="${key}"]`).onclick = fn; };
      try { bind(root, dialog, command); }
      catch (error) { void run(root, () => { throw error; }); }
    });
    await dialog.render({ force: true });
    return dialog;
  }
  return { prefs, remember, panel };
}

export { FLAG, text, esc, label, tick, fail, levels, backup, button, check, field, option, select, input, status, confirm, number, run, session };
