import { t } from "../core/i18n.mjs";

function headerSize(response) {
  const value = response.status === 206
    ? response.headers.get("content-range")?.match(/\/(\d+)\s*$/)?.[1]
    : response.headers.get("content-length")?.trim();
  return /^\d+$/.test(value) && Number.isSafeInteger(Number(value)) ? Number(value) : null;
}

async function measure(row, allowGet, signal) {
  if (!row.url) return;
  const problems = [];
  for (const method of allowGet ? ["HEAD", "GET"] : ["HEAD"]) {
    signal.throwIfAborted();
    let response;
    try {
      response = await fetch(row.url, {
        method, credentials: "same-origin",
        signal: AbortSignal.any([signal, AbortSignal.timeout(method === "HEAD" ? 20000 : 120000)])
      });
      if (!response.ok) throw Error("HTTP " + response.status);
      const announced = headerSize(response);
      if (announced !== null) {
        row.bytes = announced;
        row.method = method === "HEAD" ? method : t("budget_getHeader");
        row.status = t(method === "HEAD" ? "budget_header" : "budget_cancelBody");
        return;
      }
      if (method === "HEAD") throw Error(t("budget_noSize"));
      if (response.status === 206) throw Error(t("budget_partial"));

      let bytes = 0;
      if (response.body) {
        const reader = response.body.getReader();
        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            bytes += value.byteLength;
          }
        } finally {
          reader.releaseLock();
        }
      } else {
        bytes = (await response.blob()).size;
      }
      row.bytes = bytes;
      row.method = t("budget_getBody");
      row.status = t("budget_read");
      return;
    } catch (error) {
      signal.throwIfAborted();
      problems.push(method + ": " + error.message);
    } finally {
      if (response?.body && !response.bodyUsed) await response.body.cancel().catch(() => {});
    }
  }
  row.status = problems.join("; ");
}

export async function measureFiles(rows, allowGet, signal, progress) {
  let next = 0, completed = 0;
  progress(0, rows.length);
  async function worker() {
    while (next < rows.length) {
      signal.throwIfAborted();
      await measure(rows[next++], allowGet, signal);
      signal.throwIfAborted();
      progress(++completed, rows.length);
    }
  }
  await Promise.all(Array.from({ length: 4 }, worker));
}
