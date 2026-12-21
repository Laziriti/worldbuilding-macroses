import { drawFrame } from "./thumbnail-frame.mjs";
import { t } from "../core/i18n.mjs";

const timeout = 180000;
const failure = key => new Error(t("thumb_" + key));

export function runWorker(task) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./thumbnail-worker.mjs", import.meta.url), { type: "module" });
    const timer = setTimeout(() => finish(failure("timeout")), timeout);
    function finish(error, result) {
      clearTimeout(timer);
      worker.terminate();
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

export function createMediaProcessor(options, measure) {
  let videoQueue = Promise.resolve();
  const { width, height, fit, softness, format, quality } = options;
  return (action, source) => measure("media:" + action, async () => {
    const url = new URL(source, document.baseURI);
    if (!["http:", "https:", "blob:", "data:"].includes(url.protocol)) throw failure("protocol");
    const video = /^data:video\//i.test(url.href) || /\.(webm|mp4|m4v|ogv|ogg|mov|mkv)$/i.test(url.pathname);
    if (!video || action !== "generate") {
      const result = await measure("worker:" + action, () => runWorker({
        action, url: url.href, width, height, fit, softness, format, quality
      }));
      if (!result.video) return result;
    }
    const task = videoQueue.then(() => measure("video:decode", () => videoFrame(url.href, options)));
    videoQueue = task.then(() => {}, () => {});
    return task;
  });
}
