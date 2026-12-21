import { language } from "../../shared/core/i18n.mjs";
import { defaults, validate, msg } from "../../shared/thumbnails/thumbnail-options.mjs";
import { configure, openProgress, confirm, showReport } from "../../shared/thumbnails/thumbnail-dialogs.mjs";
import { execute } from "../../shared/thumbnails/thumbnail-run.mjs";

const lock = Symbol.for("ste14.worker-exporter.running");

export async function sceneThumbnails() {
  if (!globalThis.game?.user?.isGM || !game.world || !game.scenes || !game.packs ||
      !globalThis.foundry?.applications?.api?.DialogV2 || globalThis[lock]) {
    globalThis.ui?.notifications?.warn(msg(globalThis[lock] ? "busy" : "unavailable"));
    return null;
  }
  globalThis[lock] = true;
  let report = null;
  try {
    const Picker = foundry.applications.apps?.FilePicker?.implementation;
    const Scene = globalThis.CONFIG?.Scene?.documentClass;
    const packs = Array.from(game.packs.contents ?? game.packs.values()).filter(p => p.documentName === "Scene")
      .sort((a, b) => a.metadata.label.localeCompare(b.metadata.label, language()) || a.collection.localeCompare(b.collection));
    const key = `ste14.worker-exporter:${game.world.id}:${game.user.id}`;
    let settings = defaults(game.world.id);
    try {
      const saved = JSON.parse(localStorage.getItem(key));
      if (Array.isArray(saved?.packs)) Object.assign(settings, saved);
    } catch {}
    while (true) {
      settings = await configure(settings, packs, Picker);
      if (!settings) return null;
      let options;
      try { options = validate(settings, packs); }
      catch (error) {
        ui.notifications.warn(foundry.utils.escapeHTML(error.message));
        continue;
      }
      try { localStorage.setItem(key, JSON.stringify(settings)); } catch {}
      report = await execute({ options, Picker, Scene, openProgress, confirm });
      globalThis.SceneThumbnailExporterLastReport = report;
      await showReport(report);
      return report;
    }
  } catch (error) {
    ui.notifications.error(foundry.utils.escapeHTML(msg("title") + " — " + error.message));
    return report;
  } finally { delete globalThis[lock]; }
}
