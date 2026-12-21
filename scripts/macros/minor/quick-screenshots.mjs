import { t } from "../../shared/core/i18n.mjs";
import { canUpload, escape } from "../../shared/capture/video-settings.mjs";
import { draggable, position } from "../../shared/capture/video-target.mjs";
import { acquire, release } from "../../shared/capture/video-stream.mjs";
import { configure, editor } from "../../shared/capture/screenshot-dialogs.mjs";
import { capture, copy, encode, filename, preferences, selectArea, shot } from "../../shared/capture/screenshots.mjs";

const legacyKey = "__fvttQuickScreenshotToolV2";

export function quickScreenshots() {
  const apps = globalThis.foundry?.applications;
  const Picker = apps?.apps?.FilePicker ?? globalThis.FilePicker;
  if (!globalThis.game?.world?.id || !game.user?.id || !apps?.api?.DialogV2 || !Picker?.upload) {
    globalThis.ui?.notifications?.error(globalThis.foundry?.utils?.escapeHTML?.(shot("unsupported")) ?? shot("unsupported"));
    return null;
  }
  globalThis[legacyKey]?.destroy?.();
  if (!canUpload(Picker)) {
    ui.notifications.error(escape(shot("permission")));
    return null;
  }
  const key = `fvtt-quick-screenshot:v2:${game.world.id}:${game.user.id}`;
  let saved;
  try { saved = JSON.parse(localStorage.getItem(key)); } catch {}
  const settings = preferences(saved,game.world.id);
  function persist() {
    try { localStorage.setItem(key,JSON.stringify(settings)); }
    catch (error) { console.warn(error); }
  }
  const life = new AbortController();
  const { signal } = life;
  let source, sharing, dialog, busy = false;
  const bar = document.createElement("div");
  bar.className = "wbm-video-bar wbm-shot-bar";
  bar.setAttribute("role","toolbar");
  bar.setAttribute("aria-label",shot("title"));
  const grip = document.createElement("i");
  grip.className = "fas fa-grip-vertical";
  grip.title = t("video_drag");
  bar.append(grip);
  function button(icon,title,action) {
    const node = document.createElement("button");
    node.type = "button";
    node.title = title;
    node.setAttribute("aria-label",title);
    node.innerHTML = `<i class="fas fa-${icon}"></i>`;
    node.onclick = action;
    bar.append(node);
    return node;
  }
  const config = button("gear",shot("settings"),openSettings);
  const shutter = button("circle",shot("capture"),takeScreenshot);
  shutter.className = "wbm-video-record";
  button("times",t("close"),destroy);
  document.body.append(bar);
  const layout = () => position(bar,settings,settings.toolbar.x ?? innerWidth-155,settings.toolbar.y);
  layout();
  draggable(grip,() => {
    const {x,y} = settings.toolbar;
    return (dx,dy) => position(bar,settings,x+dx,y+dy);
  },persist);
  window.addEventListener("resize",layout,{signal});
  window.addEventListener("pagehide",destroy,{signal});

  function stopCapture() {
    sharing?.abort();
    release(source);
    source = sharing = null;
  }

  async function ensureSource() {
    if (source?.stream.getVideoTracks()[0]?.readyState === "live") return;
    stopCapture();
    if (!navigator.mediaDevices?.getDisplayMedia) throw Error(shot("screen"));
    sharing = new AbortController();
    const pending = sharing;
    const next = await acquire({ captureMode:"screenshot", captureAudio:false },pending.signal,() => {
      if (sharing !== pending) return;
      stopCapture();
      ui.notifications.info(escape(shot("ended")));
    });
    if (pending.signal.aborted) {
      release(next);
      pending.signal.throwIfAborted();
    }
    source = next;
    if (source.stream.getVideoTracks()[0].getSettings?.().displaySurface === "monitor") {
      stopCapture();
      throw Error(shot("monitor"));
    }
  }

  async function show(app) {
    dialog = app;
    shutter.disabled = true;
    try {
      const closed = new Promise(resolve => app.addEventListener("close",resolve,{once:true}));
      await app.render({force:true});
      if (signal.aborted) await app.close();
      await closed;
    } finally {
      dialog = null;
      shutter.disabled = busy;
    }
  }

  async function openSettings() {
    if (signal.aborted || busy) return;
    if (dialog) return dialog.bringToFront?.();
    try { await show(configure(settings,Picker,stopCapture,persist)); }
    catch (error) { ui.notifications.error(escape(error.message)); }
  }

  async function save(canvas) {
    const { format,quality,filenamePrefix,copyMode,destination } = settings;
    let copied = copyMode === "image" && await copy("image",canvas);
    const blob = await encode(canvas,format,quality);
    const file = new File([blob],filename(filenamePrefix,blob.type),{type:blob.type});
    signal.throwIfAborted();
    if (!canUpload(Picker)) throw Error(shot("permission"));
    const { source:storage,path:folder,bucket } = destination;
    const result = await Picker.upload(storage,folder,file,bucket ? {bucket} : {},{notify:false});
    if (!result || result.error) throw Error(result?.error || shot("upload"));
    const path = result.path ?? result.url ?? [folder,file.name].filter(Boolean).join("/");
    if (signal.aborted) return path;
    if (copyMode === "path") copied = await copy("path",path);
    const suffix = copyMode === "image" ? "Image" : "Path";
    const message = copyMode === "none" ? "saved" : (copied ? "copied" : "failed")+suffix;
    ui.notifications[copyMode === "none" || copied ? "info" : "warn"](escape(shot(message,{path})));
    return path;
  }

  async function takeScreenshot() {
    if (signal.aborted || busy || dialog) return null;
    busy = config.disabled = shutter.disabled = true;
    try {
      await ensureSource();
      if (!source || signal.aborted) return null;
      bar.hidden = true;
      const active = sharing.signal;
      const rect = await selectArea(active);
      if (!rect || active.aborted) return null;
      const frame = await capture(source,rect,active);
      signal.throwIfAborted();
      bar.hidden = false;
      layout();
      if (!settings.drawBeforeSave) return await save(frame);
      let edited;
      await show(editor(frame,settings,persist,canvas => { edited = canvas; }));
      return edited && !signal.aborted ? await save(edited) : null;
    } catch (error) {
      if (!signal.aborted && error.name !== "AbortError") {
        ui.notifications.error(escape(error.name === "NotAllowedError" ? shot("denied") : error.message || shot("error")));
      }
      return null;
    } finally {
      busy = config.disabled = shutter.disabled = bar.hidden = false;
      if (!signal.aborted) layout();
    }
  }

  function destroy() {
    if (signal.aborted) return;
    life.abort();
    stopCapture();
    persist();
    bar.remove();
    dialog?.close();
    delete globalThis[legacyKey];
    ui.notifications.info(escape(shot("closed")));
  }

  const controller = {destroy,takeScreenshot,openSettings,stopCapture};
  globalThis[legacyKey] = controller;
  ui.notifications.info(escape(shot("panel")));
  return controller;
}
