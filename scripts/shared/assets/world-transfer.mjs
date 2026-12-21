import { buildPlans, decode, msg, targetPath } from "./world-assets.mjs";

function hash(source) {
  let n = 2166136261;
  for (let i = 0; i < source.length; i++) n = Math.imul(n ^ source.charCodeAt(i), 16777619);
  return (n >>> 0).toString(16).padStart(8, "0");
}

const directory = path => path.slice(0, Math.max(0, path.lastIndexOf("/")));
const basename = path => path.split("/").at(-1);
const comparable = path => path.replace(/^\/+/, "").toLowerCase();

function storage(Picker, signal) {
  const directories = new Map();
  function ensure(dir) {
    if (!directories.has(dir)) directories.set(dir, prepare(dir));
    return directories.get(dir);
  }
  async function prepare(dir) {
    signal.throwIfAborted();
    let listing;
    try {
      listing = await Picker.browse("data", dir);
    } catch (error) {
      if (!dir) throw error;
      if (directory(dir)) await ensure(directory(dir));
      signal.throwIfAborted();
      try { await Picker.createDirectory("data", dir); }
      catch (creationError) {
        // A concurrent client may have created it. Always verify by browsing.
        signal.throwIfAborted();
        try { listing = await Picker.browse("data", dir); }
        catch { throw creationError; }
      }
      listing ??= await Picker.browse("data", dir);
    }
    if (!Array.isArray(listing?.files)) throw Error(msg("invalid"));
    return new Map(listing.files.map(file => {
      const path = decode(file).replace(/^\/+/, "");
      return [comparable(path), path];
    }));
  }
  async function upload(path, blob) {
    const dir = directory(path);
    await ensure(dir);
    signal.throwIfAborted();
    const file = new File([blob], basename(path), { type: blob.type });
    const result = await Picker.upload("data", dir, file, {}, { notify: false });
    if (!result?.path || result.error) throw Error(result?.error || msg("upload"));
    return decode(result.path).replace(/^\/+/, "");
  }
  return { ensure, upload };
}

async function download(task, { signal, route, request }, limit) {
  const url = task.external ? task.source : route(task.source.split("/").map(encodeURIComponent).join("/"));
  const response = await request(url, { signal, mode: task.external ? "cors" : "same-origin",
    credentials: task.external ? "omit" : "same-origin" });
  if (!response.ok) throw Error("HTTP " + response.status);
  if (/text\/html/i.test(response.headers.get("content-type"))) throw Error(msg("html"));
  if (Number(response.headers.get("content-length")) > limit) {
    await response.body?.cancel();
    throw Error(msg("size"));
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.byteLength;
    if (size > limit) throw Error(msg("size"));
    chunks.push(chunk);
  }
  return new Blob(chunks, { type: response.headers.get("content-type") || "application/octet-stream" });
}

async function expand(Picker, source) {
  const dir = directory(source);
  const pattern = basename(source).replace(/[.+^${}()|[\]\\]/g, "\\$&").replaceAll("*", ".*");
  const regex = new RegExp("^" + pattern + "$", "i");
  const listing = await Picker.browse("data", dir);
  const matches = listing.files.map(file => decode(file).replace(/^\/+/, ""))
    .filter(file => directory(file) === dir && regex.test(basename(file)));
  if (!matches.length) throw Error(msg("noMatches"));
  return [...new Set(matches)];
}

export async function transfer(scan, settings, context) {
  const { Picker, signal, world, progress, log } = context;
  const { ensure, upload } = storage(Picker, signal);
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const destination = settings.destFolder;
  const json = (kind, data) => upload(destination + "/wtm-" + kind + "-" + stamp + ".json",
    new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
  const { included, excluded, already } = scan;
  const statistics = {
    scannedAssets: included.length + excluded.length + already.length, includedAssets: included.length,
    excludedAssets: excluded.length, alreadyInDestination: already.length,
    copiedFiles: 0, reusedFiles: 0, failedFiles: 0, updatedReferences: 0, updatedDocuments: 0
  };
  const failures = [], updateErrors = [], tasks = [], groups = [];
  const reserved = new Map(), owners = new Set();
  const policy = settings.conflictPolicy;
  function failure(source, error) {
    failures.push({ source, error: error.message });
    statistics.failedFiles++;
    log(source + " — " + error.message, true);
  }
  async function allocate(source, desired, external, wildcard) {
    const files = await ensure(directory(desired));
    signal.throwIfAborted();
    let path = desired;
    for (let i = 1; ; i++) {
      const key = comparable(path), existing = files.get(key), prior = reserved.get(key);
      if (prior?.source === source) return prior;
      if (!prior && (!existing || policy !== "rename")) {
        const task = { source, path: existing || path, external, reused: !!existing && policy === "reuse" };
        reserved.set(key, task);
        tasks.push(task);
        return task;
      }
      if (wildcard) throw Error(msg("collision"));
      const suffix = "--" + hash(source) + (i > 1 ? "-" + i : "");
      path = desired.replace(/(\.[^./]+)?$/, suffix + "$1");
    }
  }

  for (const [i, entry] of included.entries()) {
    signal.throwIfAborted();
    progress("planning", i, included.length, statistics);
    try {
      let target = targetPath(entry, settings);
      const members = [];
      if (entry.wildcard) {
        const sources = await expand(Picker, entry.source);
        const base = directory(target);
        let folder = base;
        // Move the entire group on conflict so every filename still matches the pattern.
        for (let n = 1; ; n++) {
          signal.throwIfAborted();
          const files = await ensure(folder);
          const owned = owners.has(comparable(folder));
          if (!owned && (policy !== "rename" || !files.size)
            && !sources.some(s => reserved.has(comparable(folder + "/" + basename(s))))) break;
          folder = base + "--" + hash(entry.source) + (n > 1 ? "-" + n : "");
        }
        owners.add(comparable(folder));
        target = folder + "/" + basename(target);
        for (const source of sources) members.push(await allocate(source, folder + "/" + basename(source), false, true));
      } else members.push(await allocate(entry.source, target, entry.external, false));
      groups.push({ entry, target, members });
    } catch (error) {
      signal.throwIfAborted();
      failure(entry.source, error);
    }
  }

  let next = 0, completed = 0;
  async function worker() {
    while (next < tasks.length && !signal.aborted) {
      const task = tasks[next++];
      try {
        if (task.reused) statistics.reusedFiles++;
        else {
          const blob = await download(task, context, settings.maxFileMiB * 1048576);
          task.actual = await upload(task.path, blob);
          statistics.copiedFiles++;
        }
        task.success = true;
        log(task.source + " → " + (task.actual || task.path));
      } catch (error) {
        if (!signal.aborted) failure(task.source, error);
      }
      progress("copying", ++completed, tasks.length, statistics);
    }
  }
  const results = await Promise.allSettled(Array.from({ length: settings.concurrency }, worker));
  signal.throwIfAborted();
  for (const result of results) if (result.status === "rejected") throw result.reason;
  const successful = [];
  for (const { entry, target, members } of groups) {
    if (!members.every(task => task.success)) continue;
    if (entry.wildcard && members.some(task => (task.actual || task.path) !== directory(target) + "/" + basename(task.source))) {
      failure(entry.source, Error(msg("collision")));
      continue;
    }
    successful.push({ ...entry, target: entry.wildcard ? target : members[0].actual || members[0].path,
      reused: members.every(task => task.reused) });
  }

  const plans = buildPlans(successful);
  const metadata = { version: "2.1.0", world: { id: world.id, title: world.title }, destination };
  const mappings = successful.map(({ source, target, reused, wildcard }) => ({ source, target, reused, wildcard }));
  progress("saving", 0, 1, statistics);
  let rollbackManifest;
  try {
    rollbackManifest = await json("rollback", {
      ...metadata, format: "world-to-module-rollback", createdAt: new Date().toISOString(), note: msg("manual"),
      mappings: successful.map(({ refs }, i) => ({ ...mappings[i],
        references: refs.map(({ doc, field, kind, raw }) => ({ uuid: doc.uuid, field, kind, original: raw })) })),
      rollback: plans.map(({ doc, rollback }) => ({ uuid: doc.uuid, documentName: doc.documentName, name: doc.name, fields: rollback }))
    });
  } catch (error) {
    throw Error(msg("backupFailed") + " " + error.message);
  }
  log(rollbackManifest);
  for (const [i, { doc, updates, counts, rollback }] of plans.entries()) {
    signal.throwIfAborted();
    let count = 0;
    async function apply(patch) {
      const current = doc.toObject();
      for (const { updateKey, value } of rollback) {
        if (!Object.hasOwn(patch, updateKey)) continue;
        const live = updateKey.split(".").reduce((o, k) => o?.[k], current);
        if (JSON.stringify(value) !== JSON.stringify(live)) throw Error(msg("changed", { uuid: doc.uuid }));
      }
      if (!(await doc.update(patch))) throw Error(msg("rejected"));
      for (const key of Object.keys(patch)) count += counts[key];
    }
    try { await apply(updates); }
    catch {
      for (const [updateKey, value] of Object.entries(updates)) {
        signal.throwIfAborted();
        try { await apply({ [updateKey]: value }); }
        catch (error) {
          updateErrors.push({ uuid: doc.uuid, updateKey, message: error.message });
          log(doc.uuid + "." + updateKey + " — " + error.message, true);
        }
      }
    }
    statistics.updatedReferences += count;
    if (count) statistics.updatedDocuments++;
    progress("updating", i + 1, plans.length, statistics);
  }
  signal.throwIfAborted();
  const report = { ...metadata, format: "world-to-module-report", completedAt: new Date().toISOString(),
    settings: { ...settings, customExcludes: settings.customExcludes.split(/\r?\n/).map(s => s.trim()).filter(Boolean) },
    statistics, rollbackManifest, mappings, excluded, failures, updateErrors };
  try {
    report.reportPath = await json("report", report);
    log(report.reportPath);
  } catch (error) {
    report.reportPath = null;
    log(msg("reportFailed") + " " + error.message, true);
  }
  signal.throwIfAborted();
  return report;
}
