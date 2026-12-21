import { drawFrame } from "./thumbnail-frame.mjs";

function fail(key) {
  throw Object.assign(new Error(key), { key });
}

self.onmessage = async ({ data: task }) => {
  let bitmap, canvas;
  try {
    if (task.action === "ping") {
      if (typeof createImageBitmap !== "function" || typeof OffscreenCanvas !== "function") fail("worker");
      canvas = new OffscreenCanvas(1, 1);
      if (!canvas.getContext("2d") || !canvas.convertToBlob) fail("canvas");
      return self.postMessage({ ok: true });
    }

    const generate = task.action === "generate";
    const response = await fetch(task.url, { credentials: "same-origin", cache: "no-store" });
    if (!response.ok) throw new Error(`HTTP ${response.status} ${response.statusText}`);
    if (/^video\//i.test(response.headers.get("content-type"))) {
      await response.body?.cancel();
      if (!generate) fail("videoThumb");
      return self.postMessage({ ok: true, video: true });
    }

    const limit = 32 * 1024 * 1024;
    if (!generate && Number(response.headers.get("content-length")) > limit) fail("large");
    const source = await response.blob();
    if (!source.size) fail("empty");
    if (!generate && source.size > limit) fail("large");
    bitmap = await createImageBitmap(source);
    const { width: iw, height: ih } = bitmap;
    if (!iw || !ih) fail("empty");
    const width = generate ? task.width : iw;
    const height = generate ? task.height : ih;
    const result = { ok: true, width, height };
    if (task.action === "check") return self.postMessage(result);
    if (!generate && source.type === task.format) return self.postMessage({ ...result, blob: source });
    if (width > 8192 || height > 8192 || width * height > 16777216) fail("large");

    canvas = new OffscreenCanvas(width, height);
    drawFrame(canvas, bitmap, iw, ih, generate ? task : { format: task.format }, fail);
    bitmap.close();
    bitmap = null;
    const blob = await canvas.convertToBlob({ type: task.format, quality: task.quality });
    self.postMessage({ ...result, blob });
  } catch (error) {
    self.postMessage({ key: error.key, error: error.message });
  } finally {
    bitmap?.close();
    if (canvas) canvas.width = canvas.height = 1;
  }
};
