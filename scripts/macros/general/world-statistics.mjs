import { language, t } from "../../shared/core/i18n.mjs";
import { measureFiles } from "../../shared/budget/budget-files.mjs";
import { size } from "../../shared/budget/budget-view.mjs";
import { summarizeWorld, worldFiles } from "../../shared/statistics/world-statistics.mjs";

const esc = value => foundry.utils.escapeHTML(String(value));
const label = (key, data) => esc(t("ws_" + key, data));
const number = n => n.toLocaleString(language());
const total = group => Object.values(group).reduce((a, b) => a + b, 0);

function report({ documents, objects, pages, words, journals, scenes }) {
  const row = (name, value) => `<div><span>${name}</span><b>${number(value)}</b></div>`;
  const group = (key, counts, top, rows) => `<section>
    ${row(label(key), total(counts))}
    ${Object.entries(counts).map(([name, value]) => row(label(name), value)).join("")}
    ${rows.length ? `<h4>${label(top)}</h4>${rows.map(r => row(esc(r.name), r.count)).join("")}` : ""}
  </section>`;
  return `<div class="wb-statistics">
    <div>${row(label("pages"), pages)}${row(label("words"), words)}</div>
    <div>${group("documents", documents, "longest", journals)}
      ${group("objects", objects, "busiest", scenes)}</div>
    <small>${label("hint")}</small>
    <button type="button" data-measure><i class="fas fa-hard-drive"></i>${label("measure")}</button>
    <div role="status"></div>
  </div>`;
}

function bind(dialog) {
  const button = dialog.element.querySelector("[data-measure]");
  const status = button.nextElementSibling;
  let controller;
  dialog.addEventListener("close", () => controller?.abort(), { once: true });
  button.onclick = async () => {
    if (controller) return controller.abort();
    controller = new AbortController();
    const { signal } = controller;
    button.textContent = t("budget_stop");
    try {
      const { files, skipped, external } = worldFiles({
        world: game, origin: location.origin, route: path => foundry.utils.getRoute(path)
      });
      await measureFiles(files, false, signal, (done, count) => {
        status.textContent = number(done) + " / " + number(count);
      });
      signal.throwIfAborted();
      const known = files.filter(file => file.bytes !== null);
      const bytes = known.reduce((sum, file) => sum + file.bytes, 0);
      status.innerHTML = `<strong>${label("known", { count: number(known.length) })} · ${size(bytes)}</strong>
        <br>${label("excluded", { unknown: number(files.length - known.length),
          skipped: number(skipped), external: number(external) })}`;
    } catch (error) {
      if (!signal.aborted) console.error(error);
      status.textContent = t(signal.aborted ? "budget_stopped" : "ws_failed");
    } finally {
      controller = null;
      button.textContent = t("ws_measure");
    }
  };
}

export async function worldStatistics() {
  const { game, foundry, ui } = globalThis;
  const Dialog = foundry?.applications?.api?.DialogV2;
  if (!game?.user?.isGM || !game.scenes || !game.journal || !Dialog) {
    ui?.notifications.warn(t(game?.user?.isGM ? "budget_unavailable" : "budget_gm"));
    return null;
  }
  try {
    const dialog = new Dialog({
      window: { title: t("ws_title"), icon: "fas fa-chart-column", resizable: true },
      position: { width: Math.min(700, window.innerWidth - 24) },
      content: report(summarizeWorld(game)),
      buttons: [{ action: "close", label: t("close") }]
    });
    dialog.addEventListener("render", () => bind(dialog), { once: true });
    await dialog.render({ force: true });
    return dialog;
  } catch (error) {
    console.error(error);
    ui.notifications.error(t("ws_failed"));
    return null;
  }
}
