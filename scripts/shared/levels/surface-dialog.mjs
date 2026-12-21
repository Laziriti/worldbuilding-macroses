import { t } from "../core/i18n.mjs";
import { limits } from "./level-dialog.mjs";

const storage = "surface-gen-macro-settings-v4";
const ranges = { ...limits, wallThickness: [2, 20, 4] };
const checks = ["enableLight", "enableMove", "enableSight", "enableSound", "enableOcclusion", "autoExposure"];
const text = (key, data) => t("ls_" + key, data);
const escape = value => foundry.utils.escapeHTML(String(value));

function options(levels) {
  return {
    targetMode: ["all", "single"], targetLevel: levels.map(level => level.id),
    surfaceMode: ["alpha", "tile", "fullRect"], surfacePlacement: ["bottom", "top", "both"],
    surfaceRange: ["bottom", "top", "full"]
  };
}

export function surfaceSettings(levels, input = {}) {
  const values = {};
  for (const [key, choices] of Object.entries(options(levels))) {
    values[key] = choices.includes(input?.[key]) ? input[key] : choices[0];
  }
  for (const [key, [min, max, fallback]] of Object.entries(ranges)) {
    const n = Number(input?.[key]);
    values[key] = Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : fallback;
  }
  for (const key of [...checks, "deleteExisting", "separateByWalls"]) {
    values[key] = typeof input?.[key] === "boolean" ? input[key] : key !== "separateByWalls";
  }
  return values;
}

function hint(key, value) {
  if (key === "surfaceMode") return text(value === "fullRect" ? "fullRectHint" : value);
  if (key === "surfaceRange" && value === "full") return text("full");
  return t("lm_" + key + "_" + value + "_hint");
}

function bind(event, dialog) {
  const root = (dialog ?? event.target).element.querySelector(".wb-surfaces");
  const field = key => root.querySelector('[name="' + key + '"]');
  function update() {
    const alpha = field("surfaceMode").value === "alpha";
    const split = field("separateByWalls").checked;
    const visible = {
      targetLevel: field("targetMode").value === "single",
      edgePadding: field("surfaceMode").value !== "fullRect",
      trashFilter: alpha, separationStrength: alpha && !split,
      separateByWalls: alpha, wallThickness: alpha && split
    };
    for (const [key, show] of Object.entries(visible)) {
      field(key).disabled = !show;
      field(key).closest("label").hidden = !show;
    }
    for (const el of root.querySelectorAll("[data-hint]")) {
      el.textContent = hint(el.dataset.hint, field(el.dataset.hint).value);
    }
  }
  root.addEventListener("change", update);
  update();
}

export async function surfaceDialog(Dialog, scene, levels, count) {
  let saved;
  try { saved = JSON.parse(localStorage.getItem(storage)); } catch {}
  const values = surfaceSettings(levels, saved);
  const choices = options(levels);
  const walls = (scene.walls?.contents ?? []).filter(w => w.move > 0).length;
  const names = new Map(levels.map(l => [l.id, l.name + " (" + l.elevation.bottom + " → " + l.elevation.top + ")"]));
  const preview = levels.map(l => {
    const defaults = { anchorX: .5, anchorY: .5, scaleX: 1, scaleY: 1, offsetX: 0, offsetY: 0, rotation: 0, fit: "fill" };
    const custom = Object.entries(defaults).some(([key, value]) => (l.textures?.[key] ?? value) !== value);
    return "<li>" + escape(names.get(l.id)) + (custom ? " · " + escape(text("custom")) : "") + "</li>";
  }).join("");
  function select(key) {
    const target = key.startsWith("target");
    const items = choices[key].map(value => {
      const name = key === "targetLevel" ? names.get(value) : target || value === "fullRect"
        ? text(value) : t("lm_" + key + "_" + value);
      return `<option value="${escape(value)}" ${value === values[key] ? "selected" : ""}>${escape(name)}</option>`;
    });
    return `<label>${escape(target ? text(key) : t("lm_" + key))}<select name="${key}">${items.join("")}</select>
      ${target ? "" : '<small data-hint="' + key + '">' + escape(hint(key, values[key])) + '</small>'}</label>`;
  }
  function number(key) {
    const [min, max] = ranges[key];
    const wall = key === "wallThickness";
    return `<label>${escape(wall ? text(key) : t("lm_" + key))}
      <input type="number" required name="${key}" min="${min}" max="${max}" step="1" value="${values[key]}">
      <small>${escape(wall ? text("wallHint") : t("lm_" + key + "_hint"))}</small></label>`;
  }
  const check = key => `<label><input type="checkbox" name="${key}" ${values[key] ? "checked" : ""}>
    ${escape(text(key, { count: walls }))}</label>`;
  const result = await Dialog.prompt({
    window: { title: text("title"), icon: "fas fa-layer-group" }, position: { width: 580 },
    rejectClose: false, render: bind,
    content: `<div class="wb-level-migration wb-surfaces">
      ${count ? '<strong class="warnings">' + escape(text("existing", { count })) + '</strong>' : ""}
      ${select("targetMode")}${select("targetLevel")}
      <b>${escape(t("lm_preview", { name: scene.name }))}</b><ul>${preview}</ul>
      ${select("surfaceMode")}<div class="pair">${select("surfacePlacement")}${select("surfaceRange")}</div>
      ${check("separateByWalls")}${number("wallThickness")}${number("edgePadding")}
      ${number("trashFilter")}${number("separationStrength")}
      <fieldset><legend>${escape(text("behavior"))}</legend><div class="pair">${checks.map(check).join("")}</div></fieldset>
      ${check("deleteExisting")}</div>`,
    ok: { label: text("run"), icon: "fas fa-play", callback: (_, button) => {
      const input = {};
      for (const key of Object.keys(values)) {
        const field = button.form.elements.namedItem(key);
        input[key] = field.type === "checkbox" ? field.checked : field.value;
      }
      return surfaceSettings(levels, input);
    } }
  });
  if (result) {
    try { localStorage.setItem(storage, JSON.stringify(result)); } catch {}
  }
  return result;
}
