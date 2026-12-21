import { t } from "../../shared/core/i18n.mjs";
import { calculateBudget } from "../../shared/budget/scene-budget.mjs";
import { budgetForm, budgetResult } from "../../shared/budget/budget-view.mjs";

function download(report) {
  const blob = new Blob([JSON.stringify(report, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `cold-budget-${report.mode}-${report.summary?.id ?? report.world}.json`;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

function failure(error) {
  console.error("Scene budget", error);
  const message = t("budget_error", { message: error.message });
  ui.notifications.error(foundry.utils.escapeHTML(message));
  return message;
}

function bind(dialog, scene, levelId) {
  const root = dialog.element.querySelector(".wb-budget");
  const button = key => root.querySelector(`[data-budget="${key}"]`);
  const status = root.querySelector('[role="status"]');
  const progress = root.querySelector("progress");
  const result = root.querySelector(".budget-result");
  const stop = button("stop");
  const save = button("export");
  let job, report;

  dialog.addEventListener("close", () => job?.abort());
  stop.onclick = () => {
    stop.disabled = true;
    status.textContent = t("budget_stopping");
    job?.abort();
  };
  save.onclick = () => {
    if (report) download(report);
  };

  async function run(current) {
    if (job || (current && !scene)) return;
    if (!game.user.isGM) return ui.notifications.warn(t("budget_gm"));
    const checked = name => root.querySelector(`[name="${name}"]`).checked;
    const settings = {
      scope: root.querySelector('[name="scope"]:checked').value,
      actors: checked("actors"), scanFlags: checked("scanFlags"), audio: checked("audio"),
      playlist: checked("playlist"), allowGet: checked("allowGet")
    };
    job = new AbortController();
    const { signal } = job;
    const controls = [...root.querySelectorAll("input:enabled, button:enabled")].filter(el => el !== save);
    for (const control of controls) control.disabled = true;
    stop.disabled = false;
    save.disabled = true;
    report = null;
    result.replaceChildren();
    progress.value = 0;
    status.textContent = t("budget_collect");
    try {
      await new Promise(resolve => setTimeout(resolve, 0));
      report = await calculateBudget({
        game, scene: current ? scene : null, levelId: current ? levelId : null,
        base: document.baseURI, settings, signal,
        progress(done, total) {
          progress.max = total || 1;
          progress.value = done;
          status.textContent = t("budget_progress", { done, total });
        }
      });
      signal.throwIfAborted();
      result.innerHTML = budgetResult(report);
      progress.value = progress.max;
      save.disabled = false;
      status.textContent = t("budget_done");
    } catch (error) {
      status.textContent = signal.aborted ? t("budget_stopped") : failure(error);
    } finally {
      job = null;
      for (const control of controls) control.disabled = false;
      stop.disabled = true;
    }
  }

  button("scene").onclick = () => run(true);
  button("world").onclick = () => run(false);
}

export async function sceneBudget() {
  const { game, canvas, foundry } = globalThis;
  const Dialog = foundry?.applications?.api?.DialogV2;
  if (!game?.world || !game.scenes || !Dialog) {
    globalThis.ui?.notifications.warn(t("budget_unavailable"));
    return null;
  }
  if (!game.user?.isGM) {
    ui.notifications.warn(t("budget_gm"));
    return null;
  }
  const scene = canvas?.scene;
  const levelId = canvas?.level?.id;
  try {
    const dialog = new Dialog({
      classes: ["wb-budget-window"],
      window: { title: t("budget_title"), icon: "fas fa-network-wired" },
      position: { width: Math.min(1000, window.innerWidth - 24), top: 12 },
      content: budgetForm(scene, scene?.levels?.get(levelId), game.scenes.size),
      buttons: [{ action: "close", label: t("close"), icon: "fas fa-times" }]
    });
    dialog.addEventListener("render", () => bind(dialog, scene, levelId), { once: true });
    await dialog.render({ force: true });
    return dialog;
  } catch (error) {
    failure(error);
    return null;
  }
}
