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
    const { source, fetchMs } = task;
    const start = performance.now();
    bitmap = await createImageBitmap(source);
    const decoded = performance.now();
    const { width: iw, height: ih } = bitmap;
    if (!iw || !ih) fail("empty");
    const width = generate ? task.width : iw;
    const height = generate ? task.height : ih;
    const timing = { fetchMs, decodeMs: decoded - start, pixels: iw * ih };
    const result = { ok: true, width, height, timing };
    if (task.action === "check") return self.postMessage(result);
    if (!generate && source.type === task.format) return self.postMessage({ ...result, blob: source });
    if (width > 8192 || height > 8192 || width * height > 16777216) fail("large");

    canvas = new OffscreenCanvas(width, height);
    drawFrame(canvas, bitmap, iw, ih, generate ? task : { format: task.format }, fail);
    bitmap.close();
    bitmap = null;
    const blob = await canvas.convertToBlob({ type: task.format, quality: task.quality });
    timing.renderMs = performance.now() - decoded;
    self.postMessage({ ...result, blob });
  } catch (error) {
    self.postMessage({ key: error.key, error: error.message });
  } finally {
    bitmap?.close();
    if (canvas) canvas.width = canvas.height = 1;
  }
};
