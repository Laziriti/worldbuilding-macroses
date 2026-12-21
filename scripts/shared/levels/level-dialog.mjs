import { message } from "./level-migration.mjs";

const storage = "levels-migration-macro-settings-v5";
const choices = {
  surfaceMode: ["alpha", "tile"],
  surfacePlacement: ["bottom", "top", "both"],
  surfaceRange: ["bottom", "top", "full"],
  visibilityMode: ["all", "adjacent", "self"],
  lightRangePolicy: ["legacy", "own"]
};
export const limits = { edgePadding: [-20, 50, 3], trashFilter: [0, 50000, 500], separationStrength: [0, 20, 0] };
const escape = value => foundry.utils.escapeHTML(String(value));
const label = (key, data) => escape(message(key, data));

export function normalize(input) {
  const result = { undergroundIsolation: input?.undergroundIsolation === true };
  for (const [key, values] of Object.entries(choices)) {
    const value = String(input?.[key] ?? "").replace(/^\$+/, "");
    result[key] = values.includes(value) ? value : values[0];
  }
  for (const [key, [min,max,fallback]] of Object.entries(limits)) {
    const value = Number(input?.[key]);
    result[key] = Number.isFinite(value) ? Math.min(max, Math.max(min, Math.round(value))) : fallback;
  }
  return result;
}

export async function existingMode(Dialog, scene) {
  const flag = scene.flags?.world?.levelsMigration;
  const items = scene.levels.contents.map(l =>
    `<li>${escape(l.name)} (${escape(l.elevation.bottom)} – ${escape(l.elevation.top)})</li>`).join("");
  return Dialog.wait({
    window: { title: message("existing"), icon: "fas fa-triangle-exclamation" },
    content: `<div class="wb-level-migration">
      ${flag ? label("previous", { version: flag.version, date: new Date(flag.date).toLocaleString() }) : ""}
      <b>${label("native", { name: scene.name, count: scene.levels.contents.length })}</b>
      <ul>${items}</ul>${label("modes")}<strong>${label("backup")}</strong></div>`,
    buttons: ["cancel", "replace", "force"].map(action => ({
      action, label: message(action), default: action === "cancel", callback: () => action
    })),
    rejectClose: false
  });
}

export async function promptSettings(Dialog, levels, warnings, scene) {
  let saved;
  try { saved = JSON.parse(localStorage.getItem(storage)); } catch {}
  const settings = normalize(saved);
  function select(key) {
    const options = choices[key].map(value =>
      `<option value="${value}" ${settings[key] === value ? "selected" : ""}>${label(key+"_"+value)}</option>`).join("");
    return `<label>${label(key)}<select name="${key}">${options}</select>
      <small data-description="${key}">${label(key+"_"+settings[key]+"_hint")}</small></label>`;
  }
  const numbers = Object.entries(limits).map(([key,[min,max]]) =>
    `<label>${label(key)}<input type="number" name="${key}" min="${min}" max="${max}" step="1" value="${settings[key]}" required>
     <small>${label(key+"_hint")}</small></label>`).join("");
  const preview = levels.map(l =>
    `<li><b>${escape(l.name)}</b> · ${l.bottom} → ${l.top} · ${label("tiles", { count: l.count })}
      ${l.main ? label("promote") : ""}</li>`).join("");
  const result = await Dialog.prompt({
    window: { title: message("title"), icon: "fas fa-layer-group" },
    position: { width: 620 }, rejectClose: false,
    content: `<div class="wb-level-migration">
      <b>${label("preview", { name: scene.name })}</b><ul>${preview}</ul>
      ${warnings.length ? '<ul class="warnings">'+warnings.map(w => "<li>"+escape(w)+"</li>").join("")+'</ul>' : ""}
      ${select("surfaceMode")}${select("surfacePlacement")}${select("surfaceRange")}${numbers}
      ${select("visibilityMode")}
      <label><input type="checkbox" name="undergroundIsolation" ${settings.undergroundIsolation ? "checked" : ""}>
        ${label("isolate")}</label>
      ${select("lightRangePolicy")}<strong>${label("backup")}</strong></div>`,
    render: (event, dialog) => {
      const root = (dialog ?? event?.target)?.element?.querySelector(".wb-level-migration");
      if (root) root.onchange = ({ target }) => {
        if (!Object.hasOwn(choices, target.name)) return;
        root.querySelector('[data-description="'+target.name+'"]').textContent =
          message(target.name+"_"+target.value+"_hint");
      };
    },
    ok: {
      label: message("run"), icon: "fas fa-play",
      callback: (_, button) => {
        const field = key => button.form.elements.namedItem(key);
        const values = { undergroundIsolation: field("undergroundIsolation").checked };
        for (const key of [...Object.keys(choices), ...Object.keys(limits)]) values[key] = field(key).value;
        return normalize(values);
      }
    }
  });
  if (result) {
    try { localStorage.setItem(storage, JSON.stringify(result)); } catch {}
  }
  return result;
}
