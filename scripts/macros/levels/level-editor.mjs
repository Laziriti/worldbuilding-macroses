import { t } from "../../shared/core/i18n.mjs";
import { cascade, inspectLevels, planUpdates, rangesCurrent, validateRanges, writeUpdates } from "../../shared/levels/level-editor.mjs";

const text = (key, data) => t("le_" + key, data);
const escape = value => foundry.utils.escapeHTML(String(value));
const label = (key, data) => escape(text(key, data));
const options = ["levels", "surfaces", "stairs", "regions", "objects", "tokens", "templates", "notes", "proportional", "refresh"];
const icons = { walls: "🧱", tiles: "🖼", lights: "💡", sounds: "🔊", tokens: "👤", templates: "📐", notes: "📍" };

function summary(counts) {
  return Object.entries(counts).map(([key, n]) => text(key) + " " + n).join(" · ");
}

function description(source, model) {
  if (source.stair) return source.ids.map(id => escape(model.byId.get(id).name)).join(", ") || label("all");
  const surfaces = source.surfaces;
  const ambiguous = surfaces.some(s => s.ambiguous);
  const title = surfaces.map(s => s.name + " (" + text(s.relation) + ")").join(", ");
  const relations = [...new Set(surfaces.map(s => label(s.relation)))].join(", ");
  return `<span class="${ambiguous || !surfaces.length ? "warn" : ""}" title="${escape(title)}">
    ${ambiguous ? "⚠ " + label("ambiguous") + " · " : ""}
    ${surfaces.length ? label("surfaces") + " " + surfaces.length + " · " + relations : label("missing")}
    </span><br>` + Object.entries(source.counts).map(([key, n]) =>
      `<span title="${label(key)}">${icons[key]}${n}</span>`).join(" ");
}

function row(source, model) {
  return `<tr><th scope="row">${source.stair ? "🪜" : "🏢"} ${escape(source.name)} ${source.locked ? "🔒" : ""}
      <small>${description(source, model)}</small></th>
    <td>${source.bottom}</td><td>${source.top}</td><td>→</td>
    <td><input type="number" step="any" required value="${source.bottom}" aria-label="${escape(source.name)} · ${label("newBottom")}"></td>
    <td><input type="number" step="any" required value="${source.top}" aria-label="${escape(source.name)} · ${label("newTop")}"></td></tr>`;
}

function content(model) {
  const { levels, stairs, totals } = model;
  const button = key => `<button type="button" data-edit="${key}">${label(key)}</button>`;
  const control = (key, plus, minus) => `<div class="bulk"><label>${label(key)}
    <input type="number" step="any" value="0" name="${key}"></label>${button(plus)}${button(minus)}</div>`;
  return `<div class="wb-level-editor">
    <small>${escape(summary(totals))}<br>🔒 ${label("locked", { tiles: model.lockedTiles, regions: model.lockedRegions })}</small>
    ${totals.unassigned ? '<div class="warn">⚠ ' + label("skip") + '</div>' : ""}
    <details open><summary>${label("bulk")}</summary>
      ${control("shift", "up", "down")}${control("height", "expand", "shrink")}
      <small>${label("cascade")}</small>
    </details>
    <details open><summary>${label("table")}</summary>
      <div class="ranges"><table><thead><tr>
        ${["name", "bottom", "top", "", "newBottom", "newTop"].map(k => "<th>" + (k && label(k)) + "</th>").join("")}
      </tr></thead><tbody>${levels.map(l => row(l, model)).join("")}
        ${stairs.length ? `<tr><th colspan="6">${label("stairs")} (${stairs.length})</th></tr>` : ""}
        ${stairs.map(s => row(s, model)).join("")}
      </tbody></table></div>
    </details>
    <details open><summary>${label("options")}</summary><div class="choices">
      ${options.map(key => `<label><input type="checkbox" name="${key}"
        ${key === "stairs" && !stairs.length ? "disabled" : "checked"}>${label(key)}</label>`).join("")}
    </div><small>${label("help")}</small></details>
    <div class="tools">${button("reset")}${button("preview")}</div>
    <div class="preview" aria-live="polite" hidden></div>
  </div>`;
}

function bind(dialog, model) {
  const root = dialog.element.querySelector(".wb-level-editor");
  const field = key => root.querySelector('[name="' + key + '"]');
  const box = root.querySelector(".preview");
  const sources = [...model.levels, ...model.stairs];
  const rows = [...root.querySelectorAll("tbody tr:has(input)")].map((element, index) => {
    const [low, high] = element.querySelectorAll("input");
    return { element, low, high, source: sources[index] };
  });
  const apply = dialog.element.querySelector('button[data-action="apply"]');

  function validate() {
    box.hidden = true;
    const draft = rows.map(r => ({ ...r, bottom: r.low.valueAsNumber, top: r.high.valueAsNumber }));
    const result = validateRanges(draft);
    for (const row of draft) {
      row.element.classList.toggle("changed", result.changed.includes(row));
      row.element.classList.toggle("invalid", result.errors.some(e => e.row === row));
    }
    const messages = result.errors.map(({ row, key }) => text(key, row.source));
    messages.push(...result.overlaps.map(pair => text("overlap", pair)));
    if (apply) apply.disabled = !!result.errors.length;
    return { ...result, messages };
  }

  function review(preview) {
    const { errors, changed, messages } = validate();
    const settings = Object.fromEntries(options.map(key => [key, field(key).checked]));
    const plan = errors.length ? null : planUpdates(model, changed, settings);
    if (plan?.invalid) messages.push(text("invalid", { name: plan.invalid }));
    else if (plan && !plan.batches.size) messages.push(text("none"));
    if (messages.length && !preview) ui.notifications.warn(escape(messages.slice(0, 4).join(" ")));
    const valid = !!plan?.batches?.size;
    if (preview) {
      box.replaceChildren();
      for (const message of messages) {
        const warning = document.createElement("div");
        warning.className = "warn";
        warning.textContent = message;
        box.append(warning);
      }
      if (valid) {
        const total = document.createElement("strong");
        total.textContent = summary(plan.counts);
        box.append(total);
        for (const { source, bottom, top } of changed) {
          if (source.stair && !settings.stairs) continue;
          const line = document.createElement("div");
          line.textContent = `${source.name} [${source.bottom}, ${source.top}] → [${bottom}, ${top}]`;
          box.append(line);
        }
      }
      box.hidden = false;
      box.scrollIntoView({ block: "nearest" });
    }
    return valid ? { ...plan, settings } : null;
  }

  root.addEventListener("input", validate);
  root.addEventListener("click", event => {
    const action = event.target.closest("[data-edit]")?.dataset.edit;
    if (!action) return;
    if (action === "preview") return review(true);
    if (action === "reset") {
      for (const input of root.querySelectorAll('input[type="number"]')) input.value = input.defaultValue;
    } else {
      const shift = ["up", "down"].includes(action);
      const amount = Math.abs(field(shift ? "shift" : "height").valueAsNumber);
      if (!amount) return ui.notifications.warn(text("amount"));
      const delta = ["up", "expand"].includes(action) ? amount : -amount;
      if (shift) {
        for (const { low, high } of rows) {
          for (const input of [low, high]) if (input.value) input.valueAsNumber += delta;
        }
      } else {
        cascade(model, delta).forEach(({ bottom, top }, i) => {
          rows[i].low.value = bottom;
          rows[i].high.value = top;
        });
      }
    }
    validate();
  });
  validate();
  return () => review(false);
}

async function save(model, review) {
  const { scene } = model;
  const issue = !game.user?.isGM ? "gm" : globalThis.canvas?.scene !== scene ? "stale" : null;
  if (issue) {
    ui.notifications.error(text(issue));
    return false;
  }
  const plan = review();
  if (!plan) return false;
  if (!rangesCurrent(model, plan.batches)) {
    ui.notifications.error(text("stale"));
    return false;
  }
  try {
    await writeUpdates(scene, plan.batches);
  } catch (error) {
    ui.notifications.error(label("error", { message: error.message ?? error }));
    return false;
  }
  if (plan.settings.refresh && canvas.scene === scene) {
    try {
      canvas.perception?.update?.({ initializeLighting: true, initializeVision: true,
        refreshLighting: true, refreshVision: true, refreshTiles: true, refreshSounds: true }, true);
      await canvas.interface?.draw?.();
    } catch {
      ui.notifications.warn(text("refreshFailed"));
    }
  }
  ui.notifications.info(label("done") + " · " + escape(summary(plan.counts)));
  return plan.counts;
}

export async function levelEditor() {
  const { game, canvas, ui, foundry } = globalThis;
  const scene = canvas?.scene;
  const Dialog = foundry?.applications?.api?.DialogV2;
  const warning = !game?.user?.isGM ? "gm" : !scene?.updateEmbeddedDocuments || !Dialog ? "scene" : null;
  const model = warning ? null : inspectLevels(scene);
  const issue = warning || (!model.levels.length ? "empty" :
    model.levels.some(l => l.bottom === null || l.top === null || l.bottom >= l.top) ? "bounds" : null);
  if (issue) {
    ui?.notifications?.warn(text(issue));
    return null;
  }
  let review;
  const dialog = new Dialog({
    id: "wb-level-editor",
    window: { title: label("title"), icon: "fas fa-layer-group", resizable: true },
    position: { width: 760, height: "auto" },
    content: content(model),
    buttons: [
      { action: "apply", label: label("apply"), icon: "fas fa-check", default: true,
        callback: () => save(model, review) },
      { action: "cancel", label: escape(t("cancel")), icon: "fas fa-times" }
    ]
  });
  dialog.addEventListener("render", () => { review = bind(dialog, model); }, { once: true });
  await dialog.render({ force: true });
  return dialog;
}
