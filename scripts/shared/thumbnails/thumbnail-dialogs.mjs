import { msg, choices, ranges } from "./thumbnail-options.mjs";

const esc = value => foundry.utils.escapeHTML(String(value ?? ""));
const tr = (key, data) => esc(msg(key, data));
const wrap = html => `<div class="wb-thumbs">${html}</div>`;

function modal(title, content, actions, bind, read) {
  return new Promise((resolve, reject) => {
    const dialog = new foundry.applications.api.DialogV2({
      window: { title: msg(title), icon: "fas fa-images", resizable: true },
      position: { width: Math.min(740, window.innerWidth - 24) },
      content: wrap(content),
      buttons: actions.map(action => ({
        action, label: msg(action), default: action === "cancel" || actions.length === 1,
        callback: () => {
          try { resolve(action === "cancel" ? null : read ? read(dialog.element) : action); }
          catch (error) { reject(error); }
        }
      }))
    });
    dialog.addEventListener("render", () => {
      try { bind?.(dialog.element.querySelector(".wb-thumbs")); }
      catch (error) { reject(error); void dialog.close(); }
    }, { once: true });
    dialog.addEventListener("close", () => resolve(null), { once: true });
    Promise.resolve(dialog.render({ force: true })).catch(reject);
  });
}

export function configure(settings, packs, Picker) {
  const check = (key, suffix = "") => `<label class="tick"><input type="checkbox" name="${key}"
    ${settings[key] ? "checked" : ""}>${tr(key)}${suffix}</label>`;
  const select = key => `<label>${tr(key)}<select name="${key}">${choices[key].map(value =>
    `<option value="${value}" ${settings[key] === value ? "selected" : ""}>${tr(value)}</option>`
  ).join("")}</select></label>`;
  const numbers = (...keys) => keys.map(key => {
    const [min, max, step = 1] = ranges[key];
    return `<label>${tr(key)}<input type="number" required name="${key}" min="${min}" max="${max}"
      step="${step}" value="${esc(settings[key])}"></label>`;
  }).join("");
  const button = key => `<button type="button" data-btn="${key}">${tr(key)}</button>`;
  const html = `
    <fieldset><legend>${tr("scope")}</legend>
      ${check("world", " (" + game.scenes.size + ")")}
      <input type="search" placeholder="${tr("search")}">
      <div class="tools">${button("all")}${button("none")}<span data-count></span></div>
      <div class="packs">${packs.map(pack => `<label class="tick">
        <input type="checkbox" name="pack" value="${esc(pack.collection)}" ${settings.packs.includes(pack.collection) ? "checked" : ""}>
        <span>${esc(pack.metadata.label)} ${pack.locked ? "🔒" : ""}<small>${esc(pack.collection)}</small></span>
      </label>`).join("") || tr("noPacks")}</div>
    </fieldset>
    <fieldset>
      ${select("mode")}${check("verify")}${check("repair")}
    </fieldset>
    <fieldset data-files><legend>${tr("folder")}</legend>
      <div class="tools"><input type="text" name="folder" value="${esc(settings.folder)}">${button("browse")}</div>
      ${select("layout")}<small data-layout></small>${check("mkdir")}${check("write")}
    </fieldset>
    <fieldset data-files><legend>${tr("background")}</legend>
      <div class="fields">${numbers("width", "height", "softness")}
        ${select("fit")}${select("format")}${numbers("quality", "videoTime")}${button("preset")}</div>
      <small>${tr("mediaHint")}</small>
      <p class="notice">${tr("levels")}</p>
    </fieldset>
    <fieldset><legend>${tr("safety")}</legend>
      <div class="fields">${numbers("concurrency", "batchSize", "limit")}</div>
      <small>${tr("memory", { cpu: navigator.hardwareConcurrency || "—" })}</small>
      ${check("unlock")}${check("preview")}
      <p class="notice">${tr("warning")}</p>
    </fieldset>`;

  return modal("title", html, ["next", "cancel"], root => {
    const field = name => root.querySelector(`[name="${name}"]`);
    const on = (name, fn) => root.querySelector(`[data-btn="${name}"]`).addEventListener("click", fn);
    const items = [...root.querySelectorAll(".packs label")];
    function refresh() {
      const mode = field("mode").value;
      for (const section of root.querySelectorAll("[data-files]")) section.disabled = section.hidden = mode === "clear";
      field("verify").disabled = field("repair").disabled = mode !== "sync";
      field("unlock").disabled = mode !== "clear" && !field("write").checked;
      root.querySelector("[data-layout]").textContent = msg(field("layout").value + "Hint");
      root.querySelector("[data-count]").textContent = msg("selected") + " " + root.querySelectorAll('[name="pack"]:checked').length;
    }
    root.addEventListener("change", refresh);
    root.querySelector("input[type=search]").addEventListener("input", event => {
      const query = event.target.value.trim().toLocaleLowerCase();
      for (const item of items) item.hidden = !item.textContent.toLocaleLowerCase().includes(query);
    });
    on("all", () => {
      for (const item of items) if (!item.hidden) item.querySelector("input").checked = true;
      refresh();
    });
    on("none", () => {
      for (const item of items) item.querySelector("input").checked = false;
      refresh();
    });
    on("preset", () => {
      field("width").value = 300;
      field("height").value = 100;
    });
    on("browse", () => {
      if (!Picker) return ui.notifications.warn(msg("unavailable"));
      const picker = new Picker({
        type: "folder", activeSource: "data", current: field("folder").value.trim(),
        callback: path => {
          if (picker.activeSource && picker.activeSource !== "data") return ui.notifications.warn(msg("path"));
          field("folder").value = path;
        }
      });
      picker.render(true);
    });
    refresh();
  }, root => {
    const result = { packs: [] };
    for (const input of root.querySelectorAll(".wb-thumbs [name]")) {
      if (input.name === "pack") {
        if (input.checked) result.packs.push(input.value);
      } else result[input.name] = input.type === "checkbox" ? input.checked : input.value;
    }
    return result;
  });
}

export async function confirm({ selected, options }) {
  const { mode, write, unlock, concurrency, batchSize, folder, layout } = options;
  return await modal("confirm", `
    <strong>${tr(mode)}</strong>
    <p>${tr("selected")} ${selected} · ${tr("concurrency")} ${concurrency} · ${tr("batchSize")} ${batchSize}</p>
    ${mode === "clear" ? "" : `<p>${tr(layout)}<br><code>${esc(folder)}</code></p>
      <p>${tr(write ? "willWrite" : "onlyFiles")}</p>`}
    ${write && unlock ? `<p class="notice">${tr("unlock")}</p>` : ""}
    <p class="notice">${tr("warning")}</p>`, ["run", "cancel"]) === "run";
}

export function recentRate() {
  const samples = [];
  return (start, now, count) => {
    if (!samples.length) samples.push({ time: start, count: 0 });
    while (samples.length > 1 && samples[1].time <= now - 10000) samples.shift();
    const first = samples[0];
    samples.push({ time: now, count });
    return now > first.time ? 1000 * (count - first.count) / (now - first.time) : 0;
  };
}

export function openProgress(report) {
  let done = false;
  const rate = recentRate();
  let lastUpdate = -Infinity;
  const dialog = new foundry.applications.api.DialogV2({
    window: { title: msg("title"), icon: "fas fa-images" }, position: { width: 640 },
    content: wrap(`<div data-status>${tr("title")}</div><progress></progress><small data-active></small>
      <p>${tr("progressHint")}</p>`),
    buttons: [{ action: "stop", label: msg("stop"), callback: () => { state.stop = true; } }]
  });
  const state = {
    stop: false, active: new Map(),
    render: () => dialog.render({ force: true }),
    close() { done = true; return dialog.close(); },
    update(text) {
      if (state.stop || done) return;
      const now = performance.now();
      if (!text && now - lastUpdate < 200) return;
      lastUpdate = now;
      const root = dialog.element;
      const elapsed = (now - state.started) / 1000;
      const count = report.rows.length;
      root.querySelector("[data-status]").textContent = text || (state.draining ? msg("drain") : "") +
        msg("status", { count, total: report.selected, active: state.active.size,
          pending: state.writer?.pending || 0, skipped: report.skipped,
          recent: rate(state.started, now, count).toFixed(2),
          speed: elapsed > 0 ? (count / elapsed).toFixed(2) : 0 });
      root.querySelector("[data-active]").textContent = [...state.active.values()].join(" · ");
      if (report.selected) {
        const bar = root.querySelector("progress");
        bar.max = report.selected;
        bar.value = count;
      }
    }
  };
  dialog.addEventListener("close", () => { if (!done) state.stop = true; });
  return state;
}

function diagnostics(report, stats) {
  const { options, timing, batchUpdates, checkpoints, processingSeconds } = report;
  const lines = [msg("diagnostics"), msg(options.mode), msg(options.layout),
    ...(options.mode === "clear" || options.preview ? [] : [msg(options.write ? "willWrite" : "onlyFiles")]),
    ...["concurrency", "batchSize"].map(k => msg(k) + " " + options[k]),
    msg("cpu") + " " + (report.logicalProcessors ?? "—"),
    msg("peak") + " " + report.peakActiveScenes,
    ...Object.entries(stats).map(([key, value]) => msg(key) + " " + value),
    ""];
  const fixed = n => n.toFixed(1);
  const images = report.rows.filter(row => row.imageTiming);
  if (images.length) {
    const mean = key => fixed(images.reduce((sum, row) => sum + (row.imageTiming[key] ?? 0), 0) / images.length);
    lines.push(msg("imageTimes", { fetch: mean("fetchMs"), decode: mean("decodeMs"), render: mean("renderMs") }));
  }
  const successful = stats.updated + stats.exported + stats.cleared;
  if (processingSeconds) lines.push(msg("rates", {
    all: fixed(report.rows.length / processingSeconds), success: fixed(successful / processingSeconds)
  }));
  if (batchUpdates.length) lines.push(msg("batchTimes"));
  for (const [i, batch] of batchUpdates.entries()) {
    if (i >= 5 && i < batchUpdates.length - 5) continue;
    lines.push(`${batch.source}  ${batch.confirmed}/${batch.count}  ${fixed(batch.requestMs)}  ${fixed(batch.queueWaitMs)} ${batch.error || ""}`);
  }
  lines.push("", msg("times"));
  for (const [name, stage] of Object.entries(timing)) {
    lines.push([msg(name), stage.count, stage.errors, fixed(stage.meanMs), fixed(stage.p50Ms),
      fixed(stage.p95Ms), fixed(stage.maxMs), fixed(stage.totalMs), stage.peakActive].join(" | "));
  }
  lines.push("", msg("blocks"));
  for (const b of checkpoints) lines.push(`${b.from}–${b.to}  ${fixed(b.seconds)}  ${fixed(b.preparedPerSecond)}`);
  return lines.join("\n");
}

function download(report) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(report, null, 2)], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `scene-thumbnails-${report.runId}.json`;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

export async function showReport(report) {
  const { rows, options, batchUpdates } = report;
  const stats = { found: report.found, eligible: report.eligible, selected: report.selected,
    planned: 0, generated: 0, videos: 0, copied: 0, updated: 0, exported: 0, cleared: 0,
    skipped: 0, error: 0, sourceErrors: report.errors.length, seconds: report.processingSeconds.toFixed(2),
    requests: batchUpdates.length, confirmed: 0, requestMs: 0 };
  const errors = [...report.errors];
  let orphaned = 0;
  for (const row of rows) {
    stats[row.status]++;
    if (row.status === "updated" || row.status === "exported") {
      if (row.operation === "generate") stats.generated++;
      if (row.operation === "copy") stats.copied++;
      if (row.video) stats.videos++;
    }
    if (row.status === "error") {
      if (row.uploadedPath) orphaned++;
      errors.push({ source: row.name, stage: row.stage, message: row.reason });
    }
  }
  for (const batch of batchUpdates) {
    stats.confirmed += batch.confirmed;
    stats.requestMs += batch.requestMs;
  }
  stats.perScene = stats.confirmed ? (stats.requestMs / stats.confirmed).toFixed(1) : "—";
  stats.requestMs = stats.requestMs.toFixed(1);
  const title = report.aborted ? "aborted" : report.cancelled ? "cancelled" : errors.length ? "errors"
    : options.preview ? "previewDone" : "done";
  const text = diagnostics(report, stats);
  ui.notifications[errors.length ? "warn" : "info"](msg(title));
  await modal(title, `
    ${!report.scanComplete ? `<p class="notice">${tr("incomplete")}</p>` : ""}
    ${options.preview ? `<p>${tr("dry")}</p>` : ""}
    ${orphaned ? `<p class="notice">${tr("orphaned", { count: orphaned })}</p>` : ""}
    ${options.mode !== "clear" ? `<code>${esc(options.folder)}</code>` : ""}
    <table><tbody>${Object.entries(stats).map(([key, value]) =>
      `<tr><td>${tr(key)}</td><td>${esc(value)}</td></tr>`).join("")}</tbody></table>
    ${errors.length ? `<details open><summary>${tr("errors")}</summary><ol>${errors.slice(0, 100).map(e =>
      `<li><strong>${esc(e.source)} · ${tr(e.stage)}</strong><br>${esc(e.message)}</li>`).join("")}</ol></details>` : ""}
    <details open><summary>${tr("diagnostics")}</summary><textarea readonly>${esc(text)}</textarea></details>
    <div class="tools"><button type="button" data-copy>${tr("copy")}</button>
      <button type="button" data-download>${tr("download")}</button></div><small>${tr("reportHint")}</small>`,
  ["close"], root => {
    root.querySelector("[data-download]").onclick = () => download(report);
    root.querySelector("[data-copy]").onclick = async () => {
      try {
        await navigator.clipboard.writeText(text);
        ui.notifications.info(msg("clipboard"));
      } catch {
        const area = root.querySelector("textarea");
        area.closest("details").open = true;
        area.focus();
        area.select();
        ui.notifications.warn(msg("manual"));
      }
    };
  });
}
