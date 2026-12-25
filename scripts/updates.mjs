import { language, t } from "./shared/core/i18n.mjs";
import { getModule, MODULE_ID } from "./shared/core/module.mjs";

const DISMISSED = "dismissedVersion";
let openDialog;

export function registerUpdates() {
  game.settings.register(MODULE_ID, DISMISSED, {
    scope: "user",
    config: false,
    type: String,
    default: ""
  });
}

export async function showPendingUpdates() {
  if (game.settings.get(MODULE_ID, DISMISSED) !== getModule().version) {
    await showUpdates();
  }
}

export function showUpdates() {
  openDialog ??= displayUpdates().finally(() => { openDialog = undefined; });
  return openDialog;
}

async function displayUpdates() {
  const { version } = getModule();
  const url = new URL(`../updates/${encodeURIComponent(version)}.json`, import.meta.url);
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url.pathname} — HTTP ${response.status}`);
  const notes = await response.json();
  const changes = Array.isArray(notes) ? notes : notes?.[language()] ?? notes?.ru;
  if (!Array.isArray(changes) || !changes.length ||
      !changes.every(item => typeof item === "string" && item.trim())) {
    throw new Error(`Некорректный список изменений в ${url.pathname}`);
  }

  const items = changes.map(item => {
    const [heading, ...description] = item.split(" — ");
    const title = foundry.utils.escapeHTML(heading);
    if (!description.length) return `<li>${title}</li>`;
    return `<li><strong>${title}</strong>${foundry.utils.escapeHTML(description.join(" — "))}</li>`;
  }).join("");
  const action = await foundry.applications.api.DialogV2.wait({
    window: { title: t("updatesTitle", { version }) },
    position: { width: 540 },
    content: `<div class="wb-updates"><h3>${foundry.utils.escapeHTML(t("whatsNew"))}</h3><ul>${items}</ul></div>`,
    buttons: [
      { action: "close", label: t("close"), default: true },
      { action: "dismiss", label: t("dismiss") }
    ]
  });
  if (action === "dismiss") await game.settings.set(MODULE_ID, DISMISSED, version);
  return action;
}
