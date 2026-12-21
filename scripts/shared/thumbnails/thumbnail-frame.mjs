export function drawFrame(canvas, source, iw, ih, { fit, softness, format }, fail) {
  const { width, height } = canvas;
  const ctx = canvas.getContext("2d");
  if (!ctx) fail("canvas");
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  if (format === "image/jpeg") {
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, width, height);
  }
  if (softness) {
    if (!("filter" in ctx)) fail("blur");
    ctx.filter = `blur(${softness}px)`;
  }
  const pad = fit === "cover" ? Math.ceil(3 * softness) : 0;
  const scale = fit === "cover"
    ? Math.max((width + 2 * pad) / iw, (height + 2 * pad) / ih)
    : Math.min(width / iw, height / ih);
  const w = iw * scale, h = ih * scale;
  ctx.drawImage(source, (width - w) / 2, (height - h) / 2, w, h);
}
