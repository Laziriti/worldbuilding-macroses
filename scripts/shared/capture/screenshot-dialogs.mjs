import { t } from "../core/i18n.mjs";
import { cleanPath, escape } from "./video-settings.mjs";
import { formats, preferences, shot, tools } from "./screenshots.mjs";

const text = key => escape(shot(key));
const common = key => escape(t("video_" + key));
const field = (root,name) => root.querySelector(`[name="${name}"]`);
const cancel = () => ({ action:"cancel", label:escape(t("cancel")) });

export function configure(settings, Picker, reset, persist) {
  const dest = { ...settings.destination };
  const storage = () => [dest.source,dest.bucket].filter(Boolean).join(" / ");
  const options = (values,current) => values.map(([value,name]) =>
    `<option value="${value}" ${value === current ? "selected" : ""}>${escape(name)}</option>`).join("");
  const content = `<div class="wbm-shot-settings">
    <label>${common("folder")}<input name="folder" readonly value="${escape(dest.path)}"></label>
    <button type="button" name="browse"><i class="fas fa-folder-open"></i>${common("browse")}</button>
    <small>${text("storage")} · <span>${escape(storage())}</span></small>
    <label class="wide">${common("prefix")}<input type="text" name="prefix" value="${escape(settings.filenamePrefix)}"></label>
    <label>${common("format")}<select name="format">${options([...formats],settings.format)}</select></label>
    <label>${text("quality")}<input name="quality" type="number" min="10" max="100" value="${settings.quality}"></label>
    <label class="wide">${text("copy")}<select name="copy">${options(["none","path","image"].map(k=>[k,shot(k)]),settings.copyMode)}</select></label>
    <label class="wide"><input type="checkbox" name="draw" ${settings.drawBeforeSave ? "checked" : ""}>${text("draw")}</label>
    <label>${text("color")}<input name="color" type="color" value="${settings.drawColor}"></label>
    <label>${text("size")}<input name="size" type="number" min="1" max="50" value="${settings.brushSize}"></label>
    <button class="wide" name="reset" type="button">${common("reset")}</button>
    <small>${text("hint")}</small></div>`;
  let picker;
  const get = name => field(dialog.element,name);
  const dialog = new foundry.applications.api.DialogV2({
    window:{ title:text("settings"), icon:"fas fa-gear", resizable:true },
    position:{ width:530 }, content,
    buttons:[{ action:"save", label:common("save"), default:true, callback:() => {
      Object.assign(settings,preferences({
        ...settings, destination:dest, filenamePrefix:get("prefix").value,
        format:get("format").value, quality:get("quality").value, copyMode:get("copy").value,
        drawBeforeSave:get("draw").checked, drawColor:get("color").value, brushSize:get("size").value
      },game.world.id));
      persist();
      ui.notifications.info(text("configured"));
    } }, cancel()]
  });
  dialog.addEventListener("render",() => {
    const sync = () => {
      const png = get("format").value === "image/png";
      get("quality").disabled = png;
      get("quality").title = png ? shot("lossless") : "";
    };
    get("format").onchange = sync;
    sync();
    get("reset").onclick = () => { reset(); ui.notifications.info(common("resetDone")); };
    get("browse").disabled = !(game.user.isGM || game.user.can?.("FILES_BROWSE"));
    get("browse").onclick = async () => {
      try {
        picker?.close?.();
        picker = new Picker({ type:"folder", current:dest.path, activeSource:dest.source,
          bucket:dest.bucket ?? undefined, callback:(path,active) => {
            const p = active ?? picker;
            const source = p.activeSource ?? p.options?.activeSource ?? p.source ?? dest.source;
            dest.bucket = source === "data" ? null : p.bucket ?? p.result?.bucket ?? p.options?.bucket ?? null;
            dest.source = source;
            get("folder").value = dest.path = cleanPath(path);
            dialog.element.querySelector(".wbm-shot-settings small span").textContent = storage();
          } });
        await picker.render({ force:true });
      } catch (error) { ui.notifications.error(escape(error.message)); }
    };
  });
  dialog.addEventListener("close",() => picker?.close?.());
  return dialog;
}

function paint(ctx,{ type,points,color,width }) {
  const a = points[0], b = points.at(-1);
  ctx.strokeStyle = ctx.fillStyle = color;
  ctx.lineWidth = width;
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  const dx = b.x-a.x, dy = b.y-a.y;
  if (type === "rect") return ctx.strokeRect(a.x,a.y,dx,dy);
  ctx.beginPath();
  ctx.moveTo(a.x,a.y);
  if (type === "pen") {
    for (const p of points) ctx.lineTo(p.x,p.y);
    ctx.stroke();
    return;
  }
  const length = Math.hypot(dx,dy);
  if (length < 2) return;
  const head = Math.min(Math.max(width*3.5,14),length*0.85);
  const depth = head*Math.cos(Math.PI/6.5), half = head*Math.sin(Math.PI/6.5);
  ctx.save();
  ctx.translate(a.x,a.y);
  ctx.rotate(Math.atan2(dy,dx));
  ctx.lineCap = "butt";
  ctx.lineTo(length-depth*0.85,0);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(0,0,width/2,0,Math.PI*2);
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(length,0);
  ctx.lineTo(length-depth,half);
  ctx.lineTo(length-depth,-half);
  ctx.fill();
  ctx.restore();
}

export function editor(source, settings, persist, save) {
  let tool = settings.drawTool;
  const canvas = source.cloneNode(false);
  const ctx = canvas.getContext("2d");
  const shapes = [];
  function redraw() {
    ctx.drawImage(source,0,0);
    for (const shape of shapes) paint(ctx,shape);
  }
  redraw();
  const content = `<div class="wbm-shot-editor">
    ${Object.entries(tools).map(([key,icon])=>`<button type="button" data-tool="${key}" title="${text(key)}" aria-label="${text(key)}"><i class="fas fa-${icon}"></i></button>`).join("")}
    <label>${text("color")}<input type="color" name="color" value="${settings.drawColor}"></label>
    <label>${text("size")} <output>${settings.brushSize}</output><input name="size" type="range" min="1" max="50" value="${settings.brushSize}"></label>
    <button type="button" name="undo" title="Ctrl+Z"><i class="fas fa-rotate-left"></i>${text("undo")}</button>
    <button type="button" name="clear">${text("clear")}</button>
    <div class="wbm-shot-host"></div></div>`;
  const get = name => field(dialog.element,name);
  const dialog = new foundry.applications.api.DialogV2({
    window:{ title:text("editor"), icon:"fas fa-pen", resizable:true },
    position:{ width:Math.min(innerWidth-30,1000) }, content,
    buttons:[{ action:"save", label:text("save"), default:true, callback:() => {
      settings.drawTool = tool;
      settings.drawColor = get("color").value;
      settings.brushSize = Number(get("size").value);
      persist();
      save(canvas);
    } }, cancel()]
  });
  const undo = () => { shapes.pop(); redraw(); };
  function keydown(e) {
    if (!(e.ctrlKey || e.metaKey) || (e.code !== "KeyZ" && e.key.toLowerCase() !== "z")) return;
    e.preventDefault();
    e.stopPropagation();
    undo();
  }
  dialog.addEventListener("close",() => document.removeEventListener("keydown",keydown,true));
  dialog.addEventListener("render",() => {
    const root = dialog.element;
    root.querySelector(".wbm-shot-host").replaceChildren(canvas);
    document.addEventListener("keydown",keydown,true);
    const buttons = root.querySelectorAll("[data-tool]");
    const choose = next => {
      tool = next;
      for (const btn of buttons) btn.setAttribute("aria-pressed",String(btn.dataset.tool === tool));
    };
    for (const btn of buttons) btn.onclick = () => choose(btn.dataset.tool);
    choose(tool);
    get("undo").onclick = undo;
    get("clear").onclick = () => { shapes.length = 0; redraw(); };
    get("size").oninput = () => { root.querySelector("output").value = get("size").value; };
    canvas.onpointerdown = start => {
      if (start.button !== 0 || !start.isPrimary) return;
      start.preventDefault();
      canvas.setPointerCapture(start.pointerId);
      const r = canvas.getBoundingClientRect();
      const sx = canvas.width/r.width, sy = canvas.height/r.height;
      const point = e => ({ x:(e.clientX-r.left)*sx, y:(e.clientY-r.top)*sy });
      const points = [point(start)];
      const type = tool;
      shapes.push({ type, points, color:get("color").value, width:get("size").value*(sx+sy)/2 });
      redraw();
      canvas.onpointermove = canvas.onpointerup = e => {
        if (e.pointerId !== start.pointerId) return;
        points[type === "pen" ? points.length : 1] = point(e);
        redraw();
      };
      canvas.onlostpointercapture = () => { canvas.onpointermove = canvas.onpointerup = null; };
    };
  });
  return dialog;
}
