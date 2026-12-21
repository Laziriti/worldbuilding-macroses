import { msg } from "./thumbnail-options.mjs";

export function createWriter(group, report, Scene) {
  const buffer = [];
  const jobs = new Set();
  let tail = Promise.resolve();
  let pending = 0;

  async function send(entries, stat, submitted) {
    const start = performance.now();
    stat.queueWaitMs = start - submitted;
    for (const { row, queued } of entries) {
      row.stage = "update-document";
      row.updateWaitMs = start - queued;
      row.updateBatchSize = entries.length;
    }
    let returned;
    try {
      const updated = await Scene.updateDocuments(
        entries.map(({ row }) => ({ _id: row.id, thumb: row.requestedThumb })),
        { render: false, ...(group.pack ? { pack: group.id } : {}) }
      );
      returned = new Map(Array.from(updated ?? [], doc => [doc.id ?? doc._id, doc]));
    } catch (error) {
      stat.error = error.message || String(error);
    }
    stat.requestMs = performance.now() - start;
    for (const { row } of entries) {
      const doc = returned?.get(row.id);
      row.updateBatchRequestMs = stat.requestMs;
      if (doc && (row.requestedThumb === null ? !doc.thumb : doc.thumb === row.requestedThumb)) {
        stat.confirmed++;
        row.newThumb = row.requestedThumb;
        row.updateConfirmed = true;
        row.status = row.newThumb === null ? "cleared" : "updated";
        row.stage = "done";
      } else {
        stat.failed++;
        row.status = "error";
        row.reason = msg("unconfirmed") + (stat.error ? " " + stat.error : "");
      }
    }
  }

  function submit() {
    if (!buffer.length) return;
    const entries = buffer.splice(0);
    const submitted = performance.now();
    const stat = { source: group.key, count: entries.length, confirmed: 0, failed: 0, error: null };
    report.batchUpdates.push(stat);
    const job = tail.then(() => send(entries, stat, submitted)).finally(() => {
      pending -= entries.length;
      jobs.delete(job);
    });
    jobs.add(job);
    tail = job;
  }

  return {
    get pending() { return pending; },
    async enqueue(row, value) {
      // Keep at most one submitted batch behind the active request.
      while (jobs.size >= 2) await Promise.race(jobs);
      Object.assign(row, { status: "pending-update", stage: "queued-update", requestedThumb: value, updateConfirmed: false });
      buffer.push({ row, queued: performance.now() });
      pending++;
      if (buffer.length >= report.options.batchSize) submit();
    },
    async flush() {
      submit();
      await tail;
    }
  };
}

export function createTimer() {
  const stages = new Map();
  return {
    async measure(name, task) {
      if (!stages.has(name)) stages.set(name, { active: 0, peakActive: 0, errors: 0, samples: [] });
      const stage = stages.get(name);
      stage.peakActive = Math.max(stage.peakActive, ++stage.active);
      const start = performance.now();
      try { return await task(); }
      catch (error) { stage.errors++; throw error; }
      finally {
        stage.samples.push(performance.now() - start);
        stage.active--;
      }
    },
    summary() {
      const result = {};
      for (const [name, { samples, errors, peakActive }] of stages) {
        samples.sort((a, b) => a - b);
        const count = samples.length;
        const totalMs = samples.reduce((sum, ms) => sum + ms, 0);
        const percentile = p => samples[Math.ceil(count * p) - 1];
        result[name] = { count, errors, peakActive, totalMs, meanMs: totalMs / count,
          p50Ms: percentile(0.5), p95Ms: percentile(0.95), maxMs: samples.at(-1) };
      }
      return result;
    }
  };
}
