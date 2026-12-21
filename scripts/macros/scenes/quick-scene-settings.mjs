import { t } from "../../shared/core/i18n.mjs";

const msg = key => t("qscene_" + key);
const esc = value => foundry.utils.escapeHTML(String(value));
const label = key => esc(msg(key));

const paths = {
  tokenVision: "tokenVision", fogExploration: "fog.exploration",
  globalLight: "environment.globalLight.enabled", darkness: "environment.darknessLevel",
  threshold: "environment.globalLight.darkness.max", weather: "weather",
  gridType: "grid.type", gridSize: "grid.size", gridAlpha: "grid.alpha",
  transType: "transition.type", transDuration: "transition.duration", transActiveOnly: "transition.activeOnly",
  calWeatherFxOverride: "flags.calendaria.weatherFxOverride",
  calWeatherSoundDisabled: "flags.calendaria.weatherSoundDisabled",
  calDarknessSync: "flags.calendaria.darknessSync",
  calTopDown: "flags.calendaria.fxmasterTopDownOverride"
};

const defaults = {
  tokenVision: true, fogExploration: true, globalLight: true, darkness: 0, threshold: 0, weather: "",
  gridType: 1, gridSize: 100, gridAlpha: 0.2, transType: "", transDuration: 1500, transActiveOnly: false,
  calWeatherFxOverride: "inherit", calWeatherSoundDisabled: false, calDarknessSync: "default", calTopDown: "default"
};

function settings(scene, calendaria) {
  const values = {};
  for (const [key, path] of Object.entries(paths)) {
    if (!calendaria && key.startsWith("cal")) continue;
    values[key] = path.split(".").reduce((obj, part) => obj?.[part], scene) ?? defaults[key];
  }
  if (calendaria) {
    const view = String(values.calTopDown).toLowerCase();
    values.calTopDown = ["topdown", "sideview"].includes(view) ? view : "default";
  }
  return values;
}

function formatName(key) {
  const name = key.replace(/^fxmaster\./i, "").replace(/([a-z])([A-Z])/g, "$1 $2");
  return name.charAt(0).toUpperCase() + name.slice(1);
}

function weatherGroups() {
  const groups = { foundry: [], fx: [] };
  const exclude = /bat|crow|eagle|rat|spider|bird|fish|firefl(y|ies)|ghost|sakura|blossom|magic|crystal|star|bubble/i;
  const include = /rain|snow|fog|mist|storm|cloud|wind|leaves|leaf|autumn|ember|ash|sand|blizzard|hail|thunder|lightning/i;
  for (const key of Object.keys(globalThis.CONFIG?.weatherEffects ?? {})) {
    if (!include.test(key) || exclude.test(key)) continue;
    const group = /^fxmaster\./i.test(key) ? groups.fx : groups.foundry;
    group.push([key, formatName(key)]);
  }
  for (const group of Object.values(groups)) group.sort((a, b) => a[1].localeCompare(b[1]));
  return groups;
}

const transitions = ["fade", "swirl", "waterDrop", "morph", "crosshatch", "dots", "glitch",
  "hole", "holeSwirl", "hologram", "waves", "whiteNoise", "wind"];

function presets(effects) {
  const find = (...words) => words.map(word => effects.find(([key]) => key.toLowerCase().includes(word))?.[0]).find(Boolean);
  return {
    day: { globalLight: true, darkness: 0, threshold: 0 },
    dusk: { globalLight: true, darkness: 0.4, threshold: 0.3 },
    night: { globalLight: true, darkness: 0.75, threshold: 0.5 },
    dark: { globalLight: true, darkness: 0.95, threshold: 0.8 },
    dungeon: { globalLight: false, tokenVision: true, fogExploration: true, darkness: 0.9, calDarknessSync: "disabled" },
    rain: { weather: find("rain") }, snow: { weather: find("snow", "blizzard") },
    fog: { weather: find("fog", "mist") }, storm: { darkness: 0.5, weather: find("storm", "thunder", "lightning") },
    clear: { weather: "", calWeatherFxOverride: "off", calWeatherSoundDisabled: true },
    reset: defaults,
    explore: { globalLight: true, tokenVision: false, fogExploration: false, darkness: 0 }
  };
}

function content(values, groups, choices) {
  function check(key) {
    return `<label><input type="checkbox" name="${key}" ${values[key] ? "checked" : ""}>${label(key)}</label>`;
  }
  function range(key, min = 0, max = 1, step = 0.05) {
    const value = values[key];
    // Preserve values outside the preset range and values between slider ticks.
    const ticks = (value - min) / step;
    const increment = Math.abs(ticks - Math.round(ticks)) < 1e-8 ? step : (max === 1 ? "any" : 1);
    return `<label>${label(key)}<input type="range" name="${key}" min="${Math.min(min, value)}"
      max="${Math.max(max, value)}" step="${increment}" value="${esc(value)}"><span data-value="${key}"></span></label>`;
  }
  function select(key, options, title = key, grouped = {}) {
    const current = String(values[key]);
    const option = ([value, text]) => `<option value="${esc(value)}" ${String(value) === current ? "selected" : ""}>${esc(text)}</option>`;
    const all = [...options, ...Object.values(grouped).flat()];
    if (!all.some(([value]) => String(value) === current)) options.push([current, formatName(current)]);
    const extra = Object.entries(grouped).filter(([, items]) => items.length).map(([group, items]) =>
      `<optgroup label="${label(group)}">${items.map(option).join("")}</optgroup>`).join("");
    return `<label>${label(title)}<select name="${key}">${options.map(option).join("")}${extra}</select></label>`;
  }
  const types = foundry.canvas?.rendering?.filters?.TextureTransitionFilter?.TYPES ?? {};
  const animations = Object.values(types).map(type => [type, transitions.includes(type) ? msg(type) : formatName(type)]);
  const grids = ["none", "square", "oddR", "evenR", "oddQ", "evenQ"].map((key, index) => [index, msg(key)]);
  const override = (base, on, off) => [[base, msg("inherit")], [on, msg("on")], [off, msg("off")]];
  const section = (key, body) => `<section class="qs-${key}"><h4>${label(key)}</h4>${body}</section>`;
  const icons = ["☀️", "🌅", "🌙", "🌑", "⚔️", "🌧️", "❄️", "🌫️", "⛈️", "🔄", "♻️", "🗺️"];
  const buttons = Object.entries(choices).map(([key, patch], i) =>
    `<button type="button" data-preset="${key}" ${Object.values(patch).includes(undefined) ? "disabled" : ""}>${icons[i]} ${label(key)}</button>`);
  return `<div class="wb-quick-scene">
    ${section("vision", check("tokenVision") + check("fogExploration") + check("globalLight"))}
    ${section("lighting", range("darkness") + range("threshold"))}
    ${select("weather", [["", msg("none")]], "weather", groups)}
    ${section("grid", select("gridType", grids, "type") + range("gridSize", 50, 300, 10) + range("gridAlpha"))}
    ${section("transition", select("transType", [["", msg("none")], ...animations], "type")
      + range("transDuration", 500, 10000, 100) + check("transActiveOnly"))}
    ${"calTopDown" in values ? section("cal", select("calWeatherFxOverride", override("inherit", "on", "off"))
      + check("calWeatherSoundDisabled") + select("calDarknessSync", override("default", "enabled", "disabled"))
      + select("calTopDown", [["default", msg("inherit")], ["topdown", msg("topdown")], ["sideview", msg("sideview")]])) : ""}
    ${section("presets", buttons.join(""))}
  </div>`;
}

function bind(root, choices) {
  const fields = root.querySelector("form").elements;
  function refresh() {
    for (const span of root.querySelectorAll("[data-value]")) {
      const field = fields[span.dataset.value];
      span.textContent = field.max === "1" ? Math.round(field.value * 100) + "%" : field.value;
    }
  }
  root.addEventListener("input", refresh);
  for (const button of root.querySelectorAll("[data-preset]")) {
    button.addEventListener("click", () => {
      for (const [key, value] of Object.entries(choices[button.dataset.preset])) {
        if (!fields[key]) continue;
        if (typeof value === "boolean") fields[key].checked = value;
        else fields[key].value = value;
      }
      refresh();
    });
  }
  refresh();
}

function changes(fields, initial) {
  const patch = {};
  for (const [key, before] of Object.entries(initial)) {
    const field = fields[key];
    const value = typeof before === "boolean" ? field.checked
      : typeof before === "number" ? Number(field.value) : field.value;
    if (value !== before) patch[paths[key]] = key === "transType" && !value ? null : value;
  }
  return patch;
}

export async function quickSceneSettings() {
  const { game, canvas, foundry, ui } = globalThis;
  const Dialog = foundry?.applications?.api?.DialogV2;
  const scene = canvas?.scene;
  function canEdit() {
    if (!game?.user?.isGM) {
      ui?.notifications.warn(msg("gm"));
      return false;
    }
    if (!Dialog || !scene?.update || scene.canUserModify?.(game.user, "update") === false
      || (game.scenes?.get && game.scenes.get(scene.id) !== scene)) {
      ui?.notifications.warn(msg("missing"));
      return false;
    }
    return true;
  }
  if (!canEdit()) return null;

  const initial = settings(scene, game.modules?.get("calendaria")?.active);
  const groups = weatherGroups();
  const choices = presets([...groups.foundry, ...groups.fx]);
  async function apply(event, button) {
    if (!canEdit()) return;
    const patch = changes(button.form.elements, initial);
    if (!Object.keys(patch).length) return;
    try {
      await scene.update(patch);
      ui.notifications.info(msg("updated"));
    } catch (error) {
      console.error("quickSceneSettings", error);
      ui.notifications.error(msg("error"));
    }
  }
  const dialog = new Dialog({
    window: { title: msg("title") + " — " + scene.name, icon: "fas fa-map" },
    position: { width: Math.min(520, globalThis.innerWidth - 24 || 520) },
    content: content(initial, groups, choices),
    buttons: [
      { action: "apply", label: msg("apply"), icon: "fas fa-check", default: true, callback: apply },
      { action: "cancel", label: t("cancel"), icon: "fas fa-times" }
    ]
  });
  dialog.addEventListener("render", () => bind(dialog.element, choices), { once: true });
  await dialog.render({ force: true });
  return dialog;
}
