import { language } from "../core/i18n.mjs";
import { msg, reportPath, destination, ensureFolder, filename, inside, background } from "./thumbnail-options.mjs";
import { createTimer, createWriter } from "./thumbnail-batches.mjs";
import { createMediaProcessor, runWorker } from "./thumbnail-media.mjs";

const pause = () => new Promise(resolve => setTimeout(resolve, 0));
const reason = error => error?.message || String(error);

async function exportFile(row, group, folder, context) {
  const { report: { options, runId }, media, measure, Picker } = context;
  row.stage = "load-document";
  const scene = await measure("document:load", () => group.pack
    ? group.pack.getDocument(row.id) : game.scenes.get(row.id));
  if (!scene) throw new Error(msg("notFound"));
  row.name = scene.name;
  row.uuid = scene.uuid;
  row.oldThumb = row.newThumb = reportPath(scene.thumb);
  if (options.mode === "missing" && scene.thumb) {
    row.reason = msg("exists");
    return;
  }
  let result;
  if (options.mode === "sync" && scene.thumb) {
    row.stage = "read-thumbnail";
    const local = inside(scene.thumb, folder);
    if (local && !options.verify) {
      row.reason = msg("inFolder");
      return;
    }
    try {
      result = await media(local ? "check" : "copy", scene.thumb);
      if (local) {
        row.reason = msg("verified");
        return;
      }
      row.operation = "copy";
    } catch (error) {
      if (!options.repair) throw error;
      row.repaired = true;
      row.note = reason(error);
    }
  }
  if (!result) {
    row.stage = row.operation = "generate";
    const { source, label } = background(scene);
    row.background = reportPath(source);
    row.level = label;
    result = await media("generate", source);
  }
  const { blob, width, height, video, videoTime } = result;
  if (!blob?.size) throw new Error(msg("empty"));
  Object.assign(row, { width, height, bytes: blob.size, video: !!video, videoTime });
  const file = new File([blob], filename(options, group, row.id, runId, blob.type), { type: blob.type });
  row.stage = "upload";
  const upload = await measure("file:upload", () => Picker.upload("data", folder, file, {}, { notify: false }));
  if (!upload?.path || upload.error) throw new Error(upload?.error || msg("upload"));
  row.uploadedPath = upload.path;
}

async function prepare(row, group, folder, context, writer) {
  const start = performance.now();
  try {
    if (context.report.options.mode === "clear") row.operation = "clear";
    else {
      // Release all media references before waiting for a free batch slot.
      await exportFile(row, group, folder, context);
      if (!row.uploadedPath) {
        row.status = "skipped";
        return;
      }
    }
    if (writer) await context.measure("batch:enqueue", () => writer.enqueue(row, row.uploadedPath));
    else Object.assign(row, { status: "exported", stage: "done" });
  } catch (error) {
    row.status = "error";
    row.reason = reason(error);
  } finally { row.prepareMs = performance.now() - start; }
}

async function scan(groups, report, progress) {
  const { mode, limit } = report.options;
  const compare = new Intl.Collator(language()).compare;
  for (const group of groups) {
    if (progress.stop) break;
    progress.update(msg("reading", { name: group.label }));
    try {
      const entries = group.pack
        ? Array.from((await group.pack.getIndex({ fields: ["thumb"] })).values())
        : [...game.scenes.contents];
      entries.sort((a, b) => compare(a.name, b.name) || compare(a._id ?? a.id, b._id ?? b.id));
      report.found += entries.length;
      for (const entry of entries) {
        if ((mode === "missing" && entry.thumb) || (mode === "clear" && !entry.thumb)) continue;
        report.eligible++;
        if (limit && report.selected >= limit) continue;
        const id = entry._id ?? entry.id;
        const oldThumb = reportPath(entry.thumb);
        group.rows.push({
          id, name: entry.name, source: group.key, oldThumb, newThumb: oldThumb, uploadedPath: null,
          uuid: (group.pack ? `Compendium.${group.id}.` : "") + "Scene." + id
        });
        report.selected++;
      }
    } catch (error) {
      report.errors.push({ stage: "index", source: group.key, message: reason(error) });
    }
    await pause();
  }
  report.scanComplete = !progress.stop && !report.errors.length;
}

async function processGroup(group, context) {
  const { report, progress, Picker, Scene, folders, measure, checkpoint } = context;
  const { options } = report;
  const { pack, rows } = group;
  const errorAt = (stage, error) => report.errors.push({ source: group.key, stage, message: reason(error) });
  let restore = false, folder, next = 0;
  function record(row) {
    report.rows.push(row);
    checkpoint(false);
    progress.update();
  }
  async function runner(slot) {
    while (!progress.stop && next < rows.length) {
      const row = rows[next++];
      progress.active.set(slot, row.name);
      report.peakActiveScenes = Math.max(report.peakActiveScenes, progress.active.size);
      progress.update();
      await measure("scene:prepare", () => prepare(row, group, folder, context, progress.writer));
      progress.active.delete(slot);
      record(row);
      await pause();
    }
  }
  try {
    if (pack?.locked && options.write && !options.unlock) {
      errorAt("locked", msg("locked"));
      for (const row of rows) record(Object.assign(row, { status: "skipped", reason: msg("locked") }));
      return;
    }
    if (options.mode !== "clear") {
      folder = destination(options, group);
      progress.update(msg("preparing", { name: folder }));
      await ensureFolder(Picker, folder, options.mkdir, folders);
    }
    if (progress.stop) return;
    if (pack?.locked && options.write) {
      if (!options.unlock) throw new Error(msg("locked"));
      restore = true;
      await pack.configure({ locked: false });
      if (pack.locked) throw new Error(msg("locked"));
    }
    if (options.write) progress.writer = createWriter(group, report, Scene);
    const slots = Math.min(rows.length, options.concurrency);
    const results = await Promise.allSettled(Array.from({ length: slots }, (_, i) => runner(i)));
    for (const result of results) if (result.status === "rejected") errorAt("runner", result.reason);
  } catch (error) {
    errorAt("prepare-source", error);
    for (const row of rows.slice(next)) record(Object.assign(row, {
      status: "error", stage: "prepare-source", reason: reason(error)
    }));
  } finally {
    try {
      progress.draining = true;
      await progress.writer?.flush();
    } catch (error) {
      errorAt("flush-batches", error);
      for (const row of rows) {
        if (row.status === "pending-update") Object.assign(row, { status: "error", reason: msg("unconfirmed") });
      }
    } finally {
      progress.writer = null;
      progress.draining = false;
      if (restore) {
        try {
          await pack.configure({ locked: true });
          if (!pack.locked) throw new Error(msg("restore", { name: group.label }));
        } catch (error) {
          errorAt("restore-lock", error);
          report.aborted = true;
          ui.notifications.error(foundry.utils.escapeHTML(msg("restore", { name: group.label })));
        }
      }
      if (options.write && next) (pack || game.scenes).render?.(false);
    }
  }
}

export async function execute({ options, Picker, Scene, openProgress, confirm }) {
  const world = game.world.id;
  const report = {
    exporter: "WorldbuildingMacros.sceneThumbnails", world, options,
    runId: Date.now().toString(36) + "-" + foundry.utils.randomID(8),
    startedAt: new Date().toISOString(), found: 0, eligible: 0, selected: 0,
    scanComplete: false, aborted: false, processingSeconds: 0, rows: [], errors: [],
    batchUpdates: [], checkpoints: [], peakActiveScenes: 0, logicalProcessors: navigator.hardwareConcurrency || null
  };
  const progress = openProgress(report);
  const { measure, summary } = createTimer();
  let ticker, previous = 0, last;
  function checkpoint(force) {
    const count = report.rows.length - previous;
    if (!count || (!force && count < 100)) return;
    const now = performance.now();
    const seconds = (now - last) / 1000;
    report.checkpoints.push({ from: previous + 1, to: report.rows.length, seconds,
      preparedPerSecond: seconds ? count / seconds : 0 });
    previous = report.rows.length;
    last = now;
  }
  try {
    await progress.render();
    const groups = [];
    if (options.world) groups.push({ id: world, key: "world:" + world, label: msg("world"), rows: [] });
    for (const id of options.packs) {
      const pack = game.packs.get(id);
      if (pack?.documentName === "Scene") groups.push({ id, key: id, label: pack.metadata.label, pack, rows: [] });
      else report.errors.push({ stage: "index", source: id, message: msg("notFound") });
    }
    await scan(groups, report, progress);
    if (progress.stop || !report.selected) return report;
    if (options.preview) {
      for (const group of groups) {
        for (const row of group.rows) report.rows.push(Object.assign(row, {
          status: "planned", locked: !!group.pack?.locked,
          destination: options.mode === "clear" ? null : destination(options, group)
        }));
      }
      return report;
    }
    if (!await confirm(report) || progress.stop) {
      progress.stop = true;
      return report;
    }
    if (options.write && !Scene?.updateDocuments) throw new Error(msg("unavailable"));
    if (options.mode !== "clear") {
      if (!Picker?.upload || !Picker.browse || game.user.can?.("FILES_UPLOAD") === false ||
          game.user.can?.("FILES_BROWSE") === false) throw new Error(msg("unavailable"));
      progress.update(msg("ping"));
      await runWorker({ action: "ping" });
    }
    last = progress.started = performance.now();
    ticker = setInterval(() => progress.update(), 1000);
    const context = { report, progress, Picker, Scene, folders: new Set(), measure, checkpoint,
      media: createMediaProcessor(options, measure) };
    for (const group of groups) {
      if (progress.stop || report.aborted) break;
      if (group.rows.length) await processGroup(group, context);
    }
  } catch (error) {
    report.aborted = true;
    report.errors.push({ stage: "fatal", message: reason(error) });
  } finally {
    clearInterval(ticker);
    report.cancelled = progress.stop;
    report.finishedAt = new Date().toISOString();
    if (progress.started != null) {
      checkpoint(true);
      report.processingSeconds = (performance.now() - progress.started) / 1000;
    }
    report.timing = summary();
    try { await progress.close(); } catch {}
  }
  return report;
}
