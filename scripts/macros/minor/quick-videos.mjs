import { t } from "../../shared/core/i18n.mjs";
import { canUpload, choices, escape, label, preferences, settingsDialog } from "../../shared/capture/video-settings.mjs";
import { dimensions, draggable, pickTarget, place, position, target } from "../../shared/capture/video-target.mjs";
import { acquire, duration, pipeline, release, saveVideo } from "../../shared/capture/video-stream.mjs";

let current;

export async function quickVideos() {
  const apps = globalThis.foundry?.applications;
  if (!globalThis.game?.world?.id || !game.user?.id || !apps?.api?.DialogV2 ||
      !globalThis.MediaRecorder || !globalThis.HTMLCanvasElement?.prototype.captureStream) {
    globalThis.ui?.notifications?.error(label("unsupported"));
    return null;
  }
  for (const version of [1,2,3,4]) {
    const legacy = globalThis["__fvttQuickVideoRecorderV" + version];
    if (legacy?.destroy) await legacy.destroy();
  }
  while (current) await current.destroy();
  const Picker = apps.apps?.FilePicker ?? globalThis.FilePicker;
  const key = `fvtt-video-recorder:v4:${game.world.id}:${game.user.id}`;
  let stored;
  try { stored = JSON.parse(localStorage.getItem(key)); } catch {}
  const options = choices(MediaRecorder);
  const settings = preferences(stored, options, game.world.id, canUpload(Picker));
  function persist() {
    try { localStorage.setItem(key,JSON.stringify(settings)); }
    catch (error) { console.warn(error); }
  }
  const life = new AbortController();
  const { signal } = life;
  let dialog, selection, preparation, session, source, closing;
  const bar = document.createElement("div");
  bar.className = "wbm-video-bar";
  bar.setAttribute("role","toolbar");
  bar.setAttribute("aria-label",label("title"));
  const preview = document.createElement("div");
  preview.className = "wbm-video-preview";
  const grip = document.createElement("i");
  grip.className = "fas fa-grip-vertical";
  grip.title = label("drag");
  bar.append(grip);
  function button(icon, title, action) {
    const node = document.createElement("button");
    node.type = "button";
    node.title = title;
    node.innerHTML = `<i class="fas fa-${icon}"></i>`;
    node.onclick = action;
    bar.append(node);
    return node;
  }
  const config = button("gear",label("settings"),openSettings);
  const choose = button("crosshairs",label("target"),chooseTarget);
  const record = button("circle",label("start"),toggle);
  record.className = "wbm-video-record";
  const pause = button("pause",label("pause"),togglePause);
  const timer = document.createElement("span");
  bar.append(timer);
  const close = button("times",t("close"),destroy);
  document.body.append(bar,preview);

  function refreshPreview() {
    const rect = !signal.aborted && !session && !selection && !preparation && target(settings);
    preview.hidden = !rect;
    if (rect) {
      place(preview,rect);
      preview.textContent = label(settings.captureMode) + " · " + dimensions(rect);
    }
  }
  function update() {
    const paused = session?.pausedAt != null;
    const busy = Boolean(session || preparation);
    const saving = Boolean(session?.stopping);
    bar.dataset.state = saving ? "saving" : paused ? "paused" : session ? "recording" : "idle";
    config.disabled = choose.disabled = busy || !!selection;
    close.disabled = saving;
    record.disabled = saving || !!dialog || !!selection;
    pause.disabled = !session || saving;
    record.title = label(session ? "stop" : preparation ? "abort" : "start");
    record.firstElementChild.className = "fas fa-" + (session ? "stop" : preparation ? "times" : "circle");
    pause.title = label(paused ? "resume" : "pause");
    pause.firstElementChild.className = "fas fa-" + (paused ? "play" : "pause");
    if (!busy) timer.textContent = "00:00";
    refreshPreview();
  }
  const previewTimer = setInterval(refreshPreview,200);
  const reposition = () => position(bar,settings,settings.toolbar.x ?? innerWidth-250,settings.toolbar.y);
  draggable(grip, () => {
    const { x,y } = settings.toolbar;
    return (dx,dy) => position(bar,settings,x+dx,y+dy);
  },persist);
  window.addEventListener("resize",reposition,{ signal });
  document.addEventListener("keydown",event => {
    const active = document.activeElement;
    if (!event.altKey || event.repeat || event.ctrlKey || event.metaKey || event.shiftKey ||
        active?.matches("input,textarea,select") || active?.isContentEditable) return;
    const node = event.code === "KeyR" ? record : event.code === "KeyP" ? pause : null;
    if (!node || node.disabled) return;
    event.preventDefault();
    node.click();
  },{ capture:true,signal });

  function reset() {
    release(source);
    source = null;
  }
  function openSettings() {
    if (signal.aborted || session || selection || preparation) return;
    if (dialog) return dialog.bringToFront?.();
    dialog = settingsDialog(settings,options,Picker,() => {
      reset();
      ui.notifications.info(escape(label("resetDone")));
    }, next => {
      if (next.frameRate !== settings.frameRate || next.captureAudio !== settings.captureAudio ||
          next.captureMode !== settings.captureMode) reset();
      Object.assign(settings,next);
      persist();
    }, () => { dialog = null; update(); });
    update();
    dialog.render({ force:true });
  }
  function chooseTarget() {
    if (signal.aborted || dialog || selection || session || preparation) return;
    if (!["window","area"].includes(settings.captureMode)) {
      ui.notifications.info(escape(label("changeMode")));
      return;
    }
    selection = new AbortController();
    update();
    pickTarget(settings,options.aspect,selection.signal,() => {
      selection.abort();
      selection = null;
      persist();
      update();
    });
  }

  function report(error) {
    console.error(error);
    ui.notifications.error(escape(error?.message || label("failed")));
  }
  function ended(error) {
    if (error instanceof Error) report(error);
    if (session) stop();
    else {
      preparation?.abort();
      reset();
    }
  }
  function startRecorder(output) {
    const opts = { videoBitsPerSecond: settings.videoBitrate, audioBitsPerSecond: 128000 };
    let recorder;
    try {
      recorder = new MediaRecorder(output.stream,settings.format === "auto" ? opts : { ...opts,mimeType: settings.format });
    } catch {
      recorder = new MediaRecorder(output.stream,opts);
    }
    const chunks = [];
    let finish;
    const finished = new Promise(resolve => { finish = resolve; });
    const run = { recorder, finished, pausedAt:null, paused:0, stopping:false };
    const elapsed = () => (run.pausedAt ?? performance.now()) - run.started - run.paused;
    recorder.ondataavailable = event => { if (event.data?.size) chunks.push(event.data); };
    recorder.onerror = event => {
      report(event.error);
      stop();
    };
    recorder.onstop = async () => {
      if (session !== run) return;
      run.stopping = true;
      clearInterval(run.timer);
      const ms = run.duration ?? elapsed();
      update();
      try {
        output.stop();
        if (source?.scene || source?.stream.getVideoTracks()[0]?.readyState !== "live" || signal.aborted) reset();
        const mime = recorder.mimeType || chunks[0]?.type || "video/webm";
        await saveVideo(settings,Picker,chunks,mime,ms,dimensions(output));
      } catch (error) {
        report(error);
      } finally {
        chunks.length = 0;
        session = null;
        finish();
        update();
      }
    };
    recorder.start(1000);
    run.started = performance.now();
    run.elapsed = elapsed;
    run.timer = setInterval(() => { timer.textContent = duration(elapsed()); },250);
    session = run;
  }

  async function start() {
    if (signal.aborted || session || preparation || selection || dialog) return;
    if (settings.captureMode === "window" && !target(settings)) {
      ui.notifications.warn(escape(label("missing")));
      return;
    }
    const abort = preparation = new AbortController();
    update();
    if (settings.avoidToolbar) position(bar,settings,settings.toolbar.x,settings.toolbar.y,target(settings));
    let output;
    try {
      if (!source || source.stream.getVideoTracks()[0]?.readyState !== "live") {
        reset();
        const input = await acquire(settings,abort.signal,ended);
        if (abort.signal.aborted) return release(input);
        source = input;
      }
      const surface = source.stream.getVideoTracks()[0].getSettings?.().displaySurface;
      if (target(settings) && surface && surface !== "browser") ui.notifications.warn(escape(label("tab")));
      for (let i = settings.countdown*10; i > 0; i--) {
        timer.textContent = String(Math.ceil(i/10));
        await new Promise(resolve => setTimeout(resolve,100));
        abort.signal.throwIfAborted();
      }
      timer.textContent = "00:00";
      output = pipeline(source,settings,ended);
      startRecorder(output);
    } catch (error) {
      output?.stop();
      if (!abort.signal.aborted) {
        reset();
        if (!["AbortError","NotAllowedError"].includes(error.name)) report(error);
      }
    } finally {
      if (preparation === abort) preparation = null;
      update();
    }
  }
  function togglePause() {
    if (!session || session.stopping) return;
    try {
      if (session.pausedAt == null) {
        session.recorder.pause();
        session.pausedAt = performance.now();
      } else {
        session.recorder.resume();
        session.paused += performance.now()-session.pausedAt;
        session.pausedAt = null;
      }
      update();
    } catch (error) { report(error); }
  }
  function stop() {
    if (preparation) {
      preparation.abort();
      preparation = null;
      reset();
      update();
      return;
    }
    if (!session || session.stopping) return session?.finished;
    session.stopping = true;
    session.duration = session.elapsed();
    update();
    if (session.recorder.state !== "inactive") session.recorder.stop();
    return session.finished;
  }
  function toggle() {
    return session || preparation ? stop() : start();
  }
  function destroy() {
    return closing ??= (async () => {
      life.abort();
      selection?.abort();
      clearInterval(previewTimer);
      bar.remove();
      preview.remove();
      const saved = stop();
      reset();
      await saved;
      persist();
      if (current?.destroy === destroy) current = null;
      await dialog?.close();
    })();
  }
  update();
  reposition();
  current = { destroy, start, stop, pause:togglePause, chooseTarget, openSettings,
    resetSource() { if (!session && !preparation) reset(); } };
  return current;
}
