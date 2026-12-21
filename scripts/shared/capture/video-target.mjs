import { t } from "../core/i18n.mjs";
import { escape, label, optionHTML } from "./video-settings.mjs";

const clamp = (n, max) => Math.max(0, Math.min(n, max));
export const dimensions = r => `${Math.round(r.width)}×${Math.round(r.height)}`;
export function place(element, { x,y,width,height }) {
  Object.assign(element.style, { left: x+"px", top: y+"px", width: width+"px", height: height+"px" });
}

export function clip(r, w, h) {
  const x = clamp(r.x,w), y = clamp(r.y,h);
  const width = clamp(r.x+r.width,w) - x, height = clamp(r.y+r.height,h) - y;
  return width >= 2 && height >= 2 ? { x,y,width,height } : null;
}

function fit(x,y,width,height,aspect) {
  const ratio = aspect === "16:9" ? 16/9 : aspect === "4:3" ? 4/3 : null;
  width = Math.max(80,width);
  height = Math.max(45,height);
  if (ratio) {
    width = Math.max(width,height*ratio);
    height = width/ratio;
  }
  const scale = Math.min(1, innerWidth/width, innerHeight/height);
  width *= scale;
  height *= scale;
  return { x: clamp(x,innerWidth-width), y: clamp(y,innerHeight-height), width,height };
}

export function target(settings) {
  if (settings.captureMode === "area") {
    const a = settings.area;
    return fit(a.x*innerWidth,a.y*innerHeight,a.width*innerWidth,a.height*innerHeight,settings.aspect);
  }
  if (settings.captureMode === "window") {
    const element = settings.windowTargetId && document.getElementById(settings.windowTargetId);
    if (element && element.matches(".application, .window-app")) {
      return clip(element.getBoundingClientRect(),innerWidth,innerHeight);
    }
  }
  return null;
}

export function position(toolbar, settings, x, y, avoid = null) {
  const { width, height } = toolbar.getBoundingClientRect();
  const bounded = (x,y) => ({ x: clamp(x,innerWidth-width), y: clamp(y,innerHeight-height) });
  let point = bounded(x,y);
  if (avoid) {
    const a = avoid;
    point = [point, bounded(a.x+a.width+10,y), bounded(a.x-width-10,y),
      bounded(x,a.y+a.height+10), bounded(x,a.y-height-10)].find(p =>
      p.x+width+4 <= a.x || p.x >= a.x+a.width+4 || p.y+height+4 <= a.y || p.y >= a.y+a.height+4) ?? point;
  }
  toolbar.style.left = point.x+"px";
  toolbar.style.top = point.y+"px";
  settings.toolbar = point;
}

export function draggable(element, move, done) {
  element.onpointerdown = event => {
    if (event.button !== 0 || !event.isPrimary) return;
    event.preventDefault();
    element.setPointerCapture(event.pointerId);
    const update = move(event);
    element.onpointermove = e => {
      if (e.pointerId === event.pointerId) update(e.clientX-event.clientX,e.clientY-event.clientY);
    };
    element.onlostpointercapture = () => {
      element.onpointermove = null;
      done?.();
    };
  };
}

function editArea(root, box, settings, aspects, finish) {
  const select = root.querySelector("select");
  select.innerHTML = optionHTML(aspects, settings.aspect);
  const size = document.createElement("span");
  box.append(size);
  for (const [i,h] of ["nw","n","ne","e","se","s","sw","w"].entries()) {
    const dot = document.createElement("i");
    dot.dataset.handle = h;
    dot.style.left = [0,50,100,100,100,50,0,0][i]+"%";
    dot.style.top = [0,0,0,50,100,100,100,50][i]+"%";
    dot.style.cursor = h+"-resize";
    box.append(dot);
  }
  let rect = target(settings);
  function render(next) {
    rect = next;
    place(box,rect);
    size.textContent = dimensions(rect);
  }
  render(rect);
  select.onchange = () => render(fit(rect.x,rect.y,rect.width,select.value === "free" ? rect.height : 0,select.value));
  draggable(root.querySelector(".wbm-video-surface"), e => {
    const { x,y,width,height } = rect;
    const h = e.target.dataset.handle;
    const draw = !box.contains(e.target);
    return (dx,dy) => {
      const aspect = select.value;
      if (!draw && !h) return render(fit(x+dx,y+dy,width,height,aspect));
      const west = draw ? dx < 0 : h.includes("w");
      const north = draw ? dy < 0 : h.includes("n");
      const horizontal = draw || /[ew]/.test(h);
      const vertical = draw || /[ns]/.test(h);
      const w = draw ? Math.abs(dx) : horizontal ? width+(west ? -dx : dx) : aspect === "free" ? width : 0;
      const v = draw ? Math.abs(dy) : vertical ? height+(north ? -dy : dy) : aspect === "free" ? height : 0;
      const next = fit(0,0,w,v,aspect);
      const left = draw ? e.clientX : horizontal ? x : x+(width-next.width)/2;
      const top = draw ? e.clientY : vertical ? y : y+(height-next.height)/2;
      next.x = clamp(left+(west ? (draw ? 0 : width)-next.width : 0),innerWidth-next.width);
      next.y = clamp(top+(north ? (draw ? 0 : height)-next.height : 0),innerHeight-next.height);
      render(next);
    };
  });
  const apply = () => {
    settings.aspect = select.value;
    settings.area = { x: rect.x/innerWidth, y: rect.y/innerHeight,
      width: rect.width/innerWidth, height: rect.height/innerHeight };
    finish();
  };
  root.querySelector("button").onclick = apply;
  return apply;
}

export function pickTarget(settings, aspects, signal, finish) {
  const area = settings.captureMode === "area";
  const root = document.createElement("div");
  root.className = "wbm-video-picker";
  root.innerHTML = `<div class="wbm-video-surface"><div class="wbm-video-box"></div></div>
    <div class="wbm-video-controls"><strong>${escape(label(area ? "area" : "pick"))}</strong>
    ${area ? `<select></select><button>${escape(label("apply"))}</button>` : ""}
    <button class="wbm-video-cancel">${escape(t("cancel"))}</button></div>`;
  document.body.append(root);
  signal.addEventListener("abort", () => root.remove(), { once: true });
  root.querySelector(".wbm-video-cancel").onclick = finish;
  const box = root.querySelector(".wbm-video-box");
  let apply;
  if (area) apply = editArea(root, box, settings, aspects, finish);
  else {
    box.hidden = true;
    box.style.pointerEvents = "none";
    const surface = root.firstElementChild;
    const at = e => document.elementsFromPoint(e.clientX,e.clientY)
      .map(node => node.closest(".application, .window-app")).find(Boolean);
    surface.onpointermove = e => {
      const win = at(e);
      box.hidden = !win;
      if (win) place(box,win.getBoundingClientRect());
    };
    surface.onclick = e => {
      const win = at(e);
      if (!win) return ui.notifications.warn(escape(label("pick")));
      win.id ||= "wbm-video-" + foundry.utils.randomID();
      settings.windowTargetId = win.id;
      finish();
    };
  }
  document.addEventListener("keydown", e => {
    if (e.key === "Escape" || (apply && e.key === "Enter" && !root.lastElementChild.contains(e.target))) {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === "Escape") finish();
      else apply();
    }
  }, { capture: true, signal });
}
