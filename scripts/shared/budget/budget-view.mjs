import { language, t } from "../core/i18n.mjs";

const esc = value => foundry.utils.escapeHTML(String(value));
const label = (key, data) => esc(t("budget_" + key, data));
const limit = 150;

export function budgetForm(scene, level, count) {
  const options = ["actors", "scanFlags", "audio", "playlist", "allowGet"];
  const help = ["dataHelp", "levelHelp", "actorHelp", "flagHelp", "excludeHelp", "fileHelp"];
  return `<section class="wb-budget">
    <div><b>${label("scene")}</b> ${esc(scene?.name ?? t("budget_none"))}<br>
      <b>${label("level")}</b> ${esc(level?.name ?? "—")}<br>
      <b>${label("count")}</b> ${count}</div>
    <div>${label("intro")}</div>
    <label><input type="radio" name="scope" value="all" checked> ${label("all")}</label>
    <label><input type="radio" name="scope" value="view" ${level ? "" : "disabled"}> ${label("view")}</label>
    ${options.map(key => `<label><input type="checkbox" name="${key}"
      ${key === "actors" || key === "audio" ? "checked" : ""}> ${label(key)}</label>`).join("")}
    <small>${label("worldRule")}</small>
    <div class="budget-actions">
      <button type="button" data-budget="scene" ${scene ? "" : "disabled"}>${label("current")}</button>
      <button type="button" data-budget="world">${label("world")}</button>
      <button type="button" data-budget="stop" disabled>${label("stop")}</button>
      <button type="button" data-budget="export" disabled>${label("export")}</button>
    </div>
    <div role="status">${label("idle")}</div>
    <progress value="0" max="1"></progress>
    <div class="budget-result"></div>
    <details><summary>${label("help")}</summary><ul>
      ${help.map(key => `<li>${label(key)}</li>`).join("")}
    </ul></details>
  </section>`;
}

export function size(bytes) {
  if (!Number.isFinite(bytes)) return label("unknown");
  const units = t("budget_units").split(" ");
  let i = 0;
  while (bytes >= 1024 && i < units.length - 1) {
    bytes /= 1024;
    i++;
  }
  return esc(bytes.toLocaleString(language(), { maximumFractionDigits: i ? 2 : 0 }) + " " + units[i]);
}

function warnings({ unknownResources, missingActors }) {
  return [
    unknownResources && label("incomplete", { count: unknownResources }),
    missingActors && label("missing", { count: missingActors })
  ].filter(Boolean).map(text => `<div class="budget-warning">${text}</div>`).join("");
}

function metric(key, value) {
  return `<div>${label(key)} <b>${value}</b></div>`;
}

function table(columns, rows) {
  return `<div class="budget-scroll"><table><thead><tr>
    ${columns.map(key => `<th>${label(key)}</th>`).join("")}
    </tr></thead><tbody>${rows.join("")}</tbody></table></div>`;
}

export function budgetResult({ summary, options, files, scenes, uniqueTotals }) {
  if (scenes) {
    return `<div class="budget-summary">
      ${metric("scenes", scenes.length)}
      ${metric("documents", size(uniqueTotals.dataBytes))}
      ${metric("resources", size(uniqueTotals.resourceBytes))}
      ${metric("unique", size(uniqueTotals.estimatedTotalBytes))}
      ${warnings(uniqueTotals)}
      <small>${label("worldHelp")}</small>
    </div>` + table(["scene", "total"], scenes.map(row => `<tr>
      <td>${esc(row.name)}</td><td><b>${size(row.estimatedTotalBytes)}</b>${warnings(row)}</td>
    </tr>`));
  }
  return `<div class="budget-summary">
    <b>${esc(summary.name)}</b>
    <div>${label(summary.resourceScope)}</div>
    ${metric("sceneBytes", size(summary.sceneBytes))}
    <small>${metric("sceneFlagsBytes", size(summary.sceneFlagsBytes))}</small>
    ${options.actors ? metric("actorBytes", size(summary.actorBytes)) : ""}
    ${options.playlist ? metric("playlistBytes", size(summary.playlistBytes)) : ""}
    ${metric("resourceBytes", size(summary.resourceBytes))}
    ${metric("total", size(summary.estimatedTotalBytes))}
    ${warnings(summary)}
    ${summary.resourceScope === "view" ? `<small>${label("filtered")}</small>` : ""}
  </div>
  <small>${label("limit", { shown: Math.min(limit, files.length), count: files.length })}</small>`
    + table(["file", "source", "size", "check"], files.slice(0, limit).map(row => `<tr>
      <td>${esc(row.src)}</td><td>${esc(row.kinds.join(", "))}</td>
      <td><b>${size(row.bytes)}</b></td><td>${esc(row.method ?? "—")}<br>${esc(row.status)}</td>
    </tr>`));
}
