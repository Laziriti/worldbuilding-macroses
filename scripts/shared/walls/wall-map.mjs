import { levelTiles } from "./wall-fill.mjs";

function draw(ctx, img, texture, width, height) {
  const x = width / img.naturalWidth, y = height / img.naturalHeight;
  const scale = { cover: Math.max(x,y), contain: Math.min(x,y), width: x, height: y, none: 1 }[texture.fit];
  if (scale) {
    width = img.naturalWidth * scale;
    height = img.naturalHeight * scale;
  }
  ctx.translate(texture.offsetX ?? 0, texture.offsetY ?? 0);
  ctx.rotate((texture.rotation ?? 0) * Math.PI / 180);
  ctx.scale(texture.scaleX ?? 1, texture.scaleY ?? 1);
  ctx.drawImage(img, -(texture.anchorX ?? 0.5) * width, -(texture.anchorY ?? 0.5) * height, width, height);
}

// Sliding box filter, preserving the original alpha for tile-only maps.
function blur({ data, width, height }, radius) {
  const temp = new Uint8ClampedArray(data.length);
  function pass(src, dst, lines, size, stride, step) {
    for (let line = 0; line < lines; line++) {
      for (let channel = 0; channel < 3; channel++) {
        const base = line * stride + channel;
        let sum = 0, n = 0;
        for (let i = -radius; i < size; i++) {
          if (i + radius < size) {
            sum += src[base + (i + radius) * step];
            n++;
          }
          if (i > radius) {
            sum -= src[base + (i - radius - 1) * step];
            n--;
          }
          if (i >= 0) dst[base + i * step] = sum / n;
        }
      }
    }
  }
  pass(data, temp, height, width, width * 4, 4);
  pass(temp, data, width, height, 4, width * 4);
}

export async function prepareMap(scene, level, dim, { tiles, scale, radius, alphaBlur }, signal) {
  const surface = document.createElement("canvas");
  const { sceneWidth: w, sceneHeight: h } = dim;
  const factor = Math.floor(2048 / scale) / Math.max(w, h);
  surface.width = Math.max(1, Math.floor(w * factor));
  surface.height = Math.max(1, Math.floor(h * factor));
  const ctx = surface.getContext("2d");
  if (alphaBlur) ctx.filter = "blur(" + alphaBlur + "px)";
  ctx.scale(surface.width / w, surface.height / h);
  let loaded = 0, failed = 0;
  async function layer(src, render) {
    signal.throwIfAborted();
    ctx.save();
    try {
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.src = src;
      await img.decode();
      signal.throwIfAborted();
      render(img);
      loaded++;
    } catch (error) {
      signal.throwIfAborted();
      console.warn("Wall Fill", src, error);
      failed++;
    } finally {
      ctx.restore();
    }
  }
  if (level.background?.src) {
    await layer(level.background.src, img => {
      ctx.translate(w/2, h/2);
      draw(ctx, img, level.textures ?? level.background, w, h);
    });
  }
  if (tiles) {
    for (const tile of Array.isArray(tiles) ? tiles : levelTiles(scene, level)) {
      await layer(tile.texture.src, img => {
        const tw = tile.width ?? img.naturalWidth, th = tile.height ?? img.naturalHeight;
        ctx.globalAlpha = tile.alpha ?? 1;
        ctx.translate(tile.x - dim.sceneX + tw/2, tile.y - dim.sceneY + th/2);
        ctx.rotate((tile.rotation ?? 0) * Math.PI / 180);
        ctx.translate(-tw/2, -th/2);
        ctx.translate((tile.texture.anchorX ?? 0.5) * tw, (tile.texture.anchorY ?? 0.5) * th);
        draw(ctx, img, tile.texture, tw, th);
      });
    }
  }
  if (!loaded) return { failed };
  const image = ctx.getImageData(0, 0, surface.width, surface.height);
  if (radius) blur(image, radius);
  return { image, failed };
}
