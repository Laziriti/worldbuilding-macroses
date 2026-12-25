import { drawFrame } from "./thumbnail-frame.mjs";
import { t } from "../core/i18n.mjs";

const timeout = 180000;
const failure = key => new Error(t("thumb_" + key));

export function createWorkerPool() {
  const idle = [];
  const waiting = [];
  let free = 4;
  return {
    async run(task) {
      if (free) free--;
      else await new Promise(resolve => waiting.push(resolve));
      try { return await runWorker(task, idle); }
      finally {
        if (waiting.length) waiting.shift()();
        else free++;
      }
    },
    close() {
      for (const worker of idle) worker.terminate();
      idle.length = 0;
    }
  };
}

function runWorker(task, idle) {
  return new Promise((resolve, reject) => {
    const worker = idle.pop() ?? new Worker(new URL("./thumbnail-worker.mjs", import.meta.url), { type: "module" });
    const timer = setTimeout(() => finish(failure("timeout")), timeout);
    function finish(error, result) {
      clearTimeout(timer);
      worker.onmessage = worker.onerror = worker.onmessageerror = null;
      if (error) worker.terminate();
      else idle.push(worker);
      if (error) reject(error);
      else resolve(result);
    }
    worker.onmessage = ({ data }) => {
      if (data.ok) finish(null, data);
      else finish(data.key ? failure(data.key) : new Error(data.error || t("thumb_worker")));
    };
    worker.onerror = event => {
      event.preventDefault();
      finish(new Error(event.message || t("thumb_worker")));
    };
    worker.onmessageerror = () => finish(failure("worker"));
    try { worker.postMessage(task); }
    catch (error) { finish(error); }
  });
}

async function videoFrame(url, options) {
  const video = document.createElement("video");
  const canvas = document.createElement("canvas");
  const deadline = performance.now() + timeout;
  const remaining = () => Math.max(1, deadline - performance.now());

  function wait(ready, start) {
    return new Promise((resolve, reject) => {
      const events = ["loadedmetadata", "loadeddata", "canplay", "seeked", "error"];
      const timer = setTimeout(() => finish(failure("timeout")), remaining());
      function finish(error) {
        clearTimeout(timer);
        for (const event of events) video.removeEventListener(event, check);
        if (error) reject(error);
        else resolve();
      }
      function check() {
        if (video.error) finish(new Error(t("thumb_decode") + " " + video.error.code + " " + video.error.message));
        else if (ready()) finish();
      }
      for (const event of events) video.addEventListener(event, check);
      try {
        start();
        check();
      } catch (error) { finish(error); }
    });
  }

  try {
    video.crossOrigin = "anonymous";
    video.preload = "auto";
    video.muted = video.playsInline = true;
    await wait(() => video.readyState >= 1, () => {
      video.src = url;
      video.load();
    });
    if (!video.videoWidth || !video.videoHeight) throw failure("decode");
    const target = Number.isFinite(video.duration)
      ? Math.min(options.videoTime, Math.max(0, video.duration - 0.05))
      : options.videoTime;
    await wait(() => !video.seeking && video.readyState >= 2 &&
      (!target || Math.abs(target - video.currentTime) < 0.1), () => {
      if (target) video.currentTime = target;
    });

    canvas.width = options.width;
    canvas.height = options.height;
    drawFrame(canvas, video, video.videoWidth, video.videoHeight, options, key => { throw failure(key); });
    let timer;
    try {
      const blob = await new Promise((resolve, reject) => {
        timer = setTimeout(() => reject(failure("timeout")), remaining());
        canvas.toBlob(resolve, options.format, options.quality);
      });
      return { blob, width: canvas.width, height: canvas.height, video: true, videoTime: video.currentTime };
    } finally { clearTimeout(timer); }
  } finally {
    video.pause();
    video.removeAttribute("src");
    video.load();
    canvas.width = canvas.height = 1;
  }
}

async function download(url, generate) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(failure("timeout")), timeout);
  try {
    const response = await fetch(url, { credentials: "same-origin", cache: "no-store", signal: controller.signal });
    if (!response.ok) throw new Error(`HTTP ${response.status} ${response.statusText}`);
    if (/^video\//i.test(response.headers.get("content-type"))) {
      if (!generate) throw failure("videoThumb");
      return null;
    }
    const limit = 32 * 1024 * 1024;
    if (!generate && Number(response.headers.get("content-length")) > limit) throw failure("large");
    const blob = await response.blob();
    if (!blob.size) throw failure("empty");
    if (!generate && blob.size > limit) throw failure("large");
    return blob;
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}

export function createMediaProcessor(options, measure, runWorker) {
  let videoQueue = Promise.resolve();
  const { width, height, fit, softness, format, quality } = options;
  return (action, source) => measure("media:" + action, async () => {
    const url = new URL(source, document.baseURI);
    if (!["http:", "https:", "blob:", "data:"].includes(url.protocol)) throw failure("protocol");
    const video = /^data:video\//i.test(url.href) || /\.(webm|mp4|m4v|ogv|ogg|mov|mkv)$/i.test(url.pathname);
    if (!video || action !== "generate") {
      const start = performance.now();
      const blob = await download(url.href, action === "generate");
      if (blob) {
        const fetchMs = performance.now() - start;
        const result = await measure("worker:" + action, () => runWorker({
          action, source: blob, fetchMs, width, height, fit, softness, format, quality
        }));
        return result;
      }
    }
    const task = videoQueue.then(() => measure("video:decode", () => videoFrame(url.href, options)));
    videoQueue = task.then(() => {}, () => {});
    return task;
  });
}
