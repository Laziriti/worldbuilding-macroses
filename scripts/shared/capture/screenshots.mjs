import { t } from "../core/i18n.mjs";
import { cleanPath } from "./video-settings.mjs";
import { dimensions, place } from "./video-target.mjs";

export const shot = (key, data) => t("shot_" + key, data);
export const formats = new Map([["image/png","PNG"], ["image/webp","WebP"], ["image/jpeg","JPEG"]]);
export const tools = { pen: "pen", arrow: "arrow-right", rect: "square" };
const clamp = (n,min,max) => Math.min(max,Math.max(min,n));

export function preferences(saved, world) {
  const s = saved ?? {};
  const d = s.destination;
  return {
    destination: {
      source: d?.source || "data", bucket: d?.bucket || null,
      path: typeof d?.path === "string" ? cleanPath(d.path) : `worlds/${world}`
    },
    format: formats.has(s.format) ? s.format : "image/webp",
    quality: clamp(Math.round(s.quality) || 92,10,100),
    copyMode: ["none","path","image"].includes(s.copyMode) ? s.copyMode : s.copyPath === false ? "none" : "path",
    drawBeforeSave: s.drawBeforeSave === true,
    drawTool: Object.hasOwn(tools,s.drawTool) ? s.drawTool : "pen",
    drawColor: /^#[0-9a-f]{6}$/i.test(s.drawColor) ? s.drawColor : "#ff3030",
    brushSize: clamp(Math.round(s.brushSize) || 5,1,50),
    filenamePrefix: String(s.filenamePrefix ?? "").trim().replace(/[\\/:*?"<>|\s_]+/g,"_").replace(/^\.+|\.+$/g,"") || "screenshot",
    toolbar: {
      x: Number.isFinite(s.toolbar?.x) ? s.toolbar.x : null,
      y: Number.isFinite(s.toolbar?.y) ? s.toolbar.y : 80
    }
  };
}

export function selectArea(signal) {
  return new Promise(resolve => {
    const overlay = document.createElement("div");
    overlay.className = "wbm-shot-overlay";
    const help = document.createElement("span");
    help.textContent = shot("select");
    const box = document.createElement("div");
    box.hidden = true;
    overlay.append(help,box);
    document.body.append(overlay);
    function finish(rect) {
      overlay.remove();
      document.removeEventListener("keydown",key,true);
      signal.removeEventListener("abort",cancel);
      resolve(rect);
    }
    const cancel = () => finish(null);
    function key(e) {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      cancel();
    }
    signal.addEventListener("abort",cancel);
    document.addEventListener("keydown",key,true);
    overlay.oncontextmenu = e => { e.preventDefault(); cancel(); };
    overlay.ondblclick = () => finish({ x:0, y:0, width:innerWidth, height:innerHeight });
    overlay.onpointercancel = cancel;
    overlay.onpointerdown = start => {
      if (start.button !== 0 || !start.isPrimary) return;
      overlay.setPointerCapture(start.pointerId);
      box.hidden = true;
      overlay.onpointermove = overlay.onpointerup = e => {
        if (e.pointerId !== start.pointerId) return;
        const x = clamp(e.clientX,0,innerWidth), y = clamp(e.clientY,0,innerHeight);
        const rect = { x:Math.min(start.clientX,x), y:Math.min(start.clientY,y),
          width:Math.abs(start.clientX-x), height:Math.abs(start.clientY-y) };
        if (e.type === "pointerup") {
          overlay.onpointermove = overlay.onpointerup = null;
          box.hidden = true;
          if (rect.width >= 6 && rect.height >= 6) finish(rect);
          return;
        }
        place(box,rect);
        box.hidden = false;
        box.textContent = dimensions(rect);
      };
    };
  });
}

export function crop(rect, { videoWidth:w, videoHeight:h }, surface, viewport) {
  const { innerWidth:iw, innerHeight:ih } = viewport;
  const ow = Math.max(iw,viewport.outerWidth || iw), oh = Math.max(ih,viewport.outerHeight || ih);
  const difference = (width,height) => Math.abs(w/h * height/width - 1);
  // Window sharing can include the frame and title bar. Tab sharing never does.
  const framed = surface !== "browser" && difference(iw,ih) >= 0.015 && difference(ow,oh) < difference(iw,ih);
  const left = framed ? (ow-iw)/2 : 0;
  const top = framed ? Math.max(0,oh-ih-left) : 0;
  const sx = w/(framed ? ow : iw), sy = h/(framed ? oh : ih);
  const x = clamp(Math.round((rect.x+left)*sx),0,w-1);
  const y = clamp(Math.round((rect.y+top)*sy),0,h-1);
  return [x,y,clamp(Math.round(rect.width*sx),1,w-x),clamp(Math.round(rect.height*sy),1,h-y)];
}

export async function capture({ stream,video }, rect, signal) {
  // Let the overlay disappear from both the page and the shared stream.
  await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  if (video.requestVideoFrameCallback) {
    for (let i=0; i<2; i++) {
      await new Promise(resolve => {
        const id = video.requestVideoFrameCallback(() => { clearTimeout(timer); resolve(); });
        const timer = setTimeout(() => { video.cancelVideoFrameCallback(id); resolve(); },400);
      });
    }
  } else await new Promise(resolve => setTimeout(resolve,300));
  signal.throwIfAborted();
  const [track] = stream.getVideoTracks();
  if (track.readyState !== "live" || video.readyState < 2) throw Error(t("video_noSource"));
  const [x,y,w,h] = crop(rect,video,track.getSettings?.().displaySurface,window);
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  canvas.getContext("2d").drawImage(video,x,y,w,h,0,0,w,h);
  return canvas;
}

export function encode(canvas, format, quality) {
  return new Promise((resolve,reject) => {
    if (format === "image/jpeg") {
      const background = canvas.cloneNode(false);
      const ctx = background.getContext("2d");
      ctx.fillStyle = "#1a1a1a";
      ctx.fillRect(0,0,canvas.width,canvas.height);
      ctx.drawImage(canvas,0,0);
      canvas = background;
    }
    canvas.toBlob(blob => blob ? resolve(blob) : reject(Error(shot("error"))),format,quality/100);
  });
}

export function filename(prefix, type, date = new Date()) {
  const local = new Date(date.getTime()-date.getTimezoneOffset()*60000);
  const stamp = local.toISOString().slice(0,-1).replace("T","_").replace(/[:.]/g,"-");
  const extension = type === "image/jpeg" ? "jpg" : type.split("/")[1];
  return `${prefix}_${stamp}.${extension}`;
}

export async function copy(mode, value) {
  try {
    if (mode === "image") {
      if (!navigator.clipboard?.write || !globalThis.ClipboardItem) return false;
      await navigator.clipboard.write([new ClipboardItem({ "image/png":encode(value,"image/png",100) })]);
    } else await navigator.clipboard.writeText(value);
    return true;
  } catch (error) {
    console.warn(error);
    if (mode === "image") return false;
    const field = document.createElement("textarea");
    try {
      field.value = value;
      field.style.cssText = "position:fixed;left:-10000px";
      document.body.append(field);
      field.select();
      return document.execCommand("copy");
    } catch { return false; }
    finally { field.remove(); }
  }
}
