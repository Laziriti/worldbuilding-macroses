const previews = new Map();

async function rasterize(path, signal, limit = Infinity) {
  const response = await fetch(path, { signal });
  if (!response.ok) throw Error(`HTTP ${response.status}`);
  const image = new Image();
  image.decoding = "async";
  const url = URL.createObjectURL(await response.blob());
  try {
    image.src = url;
    await image.decode();
    signal?.throwIfAborted();
    const width = image.naturalWidth, height = image.naturalHeight;
    if (!width || !height) throw Error("Invalid image dimensions");
    const scale = Math.min(1, limit / Math.max(width, height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const context = canvas.getContext("2d");
    context.imageSmoothingQuality = "high";
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return { canvas, width, height };
  } finally {
    URL.revokeObjectURL(url);
    image.removeAttribute("src");
  }
}

export function previewQueue(signal) {
  const pending = new Map();
  let running = 0;
  signal.addEventListener("abort", () => pending.clear(), { once: true });

  async function load(path, job) {
    running++;
    let preview;
    try {
      const { canvas, width, height } = await rasterize(path, signal, 220);
      preview = { src: canvas.toDataURL("image/webp", 0.8), width, height };
      if (previews.size >= 256) previews.delete(previews.keys().next().value);
      previews.set(path, preview);
    } catch (error) {
      if (!signal.aborted) console.warn("Image preview", error);
    } finally {
      running--;
      pending.delete(path);
      pump();
    }
    for (const [node, show] of job.targets) {
      if (node.isConnected && !signal.aborted) show(preview);
    }
  }

  function pump() {
    for (const [path, job] of pending) {
      if (running >= 2) break;
      if (job.started) continue;
      if (![...job.targets.keys()].some(node => node.isConnected)) {
        pending.delete(path);
        continue;
      }
      job.started = true;
      void load(path, job);
    }
  }

  return (path, node, show) => {
    if (signal.aborted) return;
    if (previews.has(path)) return show(previews.get(path));
    if (!pending.has(path)) pending.set(path, { targets: new Map() });
    pending.get(path).targets.set(node, show);
    pump();
  };
}

export async function copyImage(path) {
  if (!navigator.clipboard?.write || !globalThis.ClipboardItem) throw Error("Clipboard unavailable");
  const original = rasterize(path);
  const png = original.then(({ canvas }) => new Promise((resolve, reject) => {
    canvas.toBlob(blob => blob ? resolve(blob) : reject(Error("PNG encoding failed")), "image/png");
  }));
  // The browser may reject the write before it consumes the deferred PNG.
  png.catch(() => {});
  await navigator.clipboard.write([new ClipboardItem({ "image/png": png })]);
  const { width, height } = await original;
  return { width, height };
}
