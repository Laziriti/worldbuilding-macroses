import { label, escape, canUpload } from "./video-settings.mjs";
import { target } from "./video-target.mjs";
import { fixWebmDuration } from "./webm-duration.mjs";

export function duration(ms) {
  const s = Math.floor(ms/1000);
  return [Math.floor(s/3600), Math.floor(s/60)%60, s%60].slice(s >= 3600 ? 0 : 1)
    .map(n => String(n).padStart(2,"0")).join(":");
}

export function frame(rect, width, height, scaling) {
  const { x,y,width:w,height:h } = rect;
  if (scaling === "stretch") return [x,y,w,h,0,0,width,height];
  if (scaling === "cover") {
    const scale = Math.max(width/w,height/h);
    const sw = width/scale, sh = height/scale;
    return [x+(w-sw)/2,y+(h-sh)/2,sw,sh,0,0,width,height];
  }
  const scale = Math.min(width/w,height/h);
  const dw = w*scale, dh = h*scale;
  return [x,y,w,h,(width-dw)/2,(height-dh)/2,dw,dh];
}

export function release(source) {
  if (!source) return;
  for (const track of source.stream.getTracks()) {
    track.onended = null;
    track.stop();
  }
  if (source.video) {
    source.video.pause();
    source.video.srcObject = null;
    source.video.remove();
  }
}

export async function acquire(settings, signal, ended) {
  const { captureMode, frameRate, captureAudio: audio } = settings;
  const scene = captureMode === "canvas";
  let stream, board;
  if (scene) {
    board = globalThis.canvas?.app?.canvas ?? globalThis.canvas?.app?.view ?? document.getElementById("board");
    if (!board?.captureStream || !board.width || !board.height) throw Error(label("board"));
    stream = board.captureStream(frameRate);
  } else {
    if (!navigator.mediaDevices?.getDisplayMedia) throw Error(label("screen"));
    try {
      stream = await navigator.mediaDevices.getDisplayMedia({
        video: frameRate ? { frameRate: { ideal: frameRate, max: frameRate } } : true, audio,
        preferCurrentTab: true, selfBrowserSurface: "include",
        surfaceSwitching: captureMode === "screenshot" ? "exclude" : "include",
        systemAudio: audio ? "include" : "exclude"
      });
    } catch (e) {
      signal.throwIfAborted();
      if (!["TypeError","OverconstrainedError"].includes(e.name)) throw e;
      stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio });
    }
  }
  const source = { stream, scene };
  const cancel = () => release(source);
  signal.addEventListener("abort", cancel, { once: true });
  let timeout;
  try {
    signal.throwIfAborted();
    const [track] = stream.getVideoTracks();
    if (track?.readyState !== "live") throw Error(label("noSource"));
    track.onended = ended;
    if (scene && settings.resolution === "source") {
      return { ...source, videoWidth: board.width, videoHeight: board.height };
    }
    const video = source.video = document.createElement("video");
    video.muted = video.playsInline = true;
    video.className = "wbm-video-source";
    video.srcObject = stream;
    document.body.append(video);
    await Promise.race([video.play(), new Promise((_,reject) => {
      timeout = setTimeout(() => reject(Error(label("noSource"))),10000);
    })]);
    signal.throwIfAborted();
    if (!video.videoWidth || !video.videoHeight) throw Error(label("noSource"));
    return source;
  } catch (e) {
    release(source);
    throw e;
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener("abort",cancel);
  }
}

export function pipeline({ stream, video, videoWidth, videoHeight }, settings, failed) {
  const { captureMode, resolution, scaling, frameRate } = settings;
  const cropped = ["area","window"].includes(captureMode);
  if (!cropped && resolution === "source") {
    return { stream, width: video?.videoWidth ?? videoWidth, height: video?.videoHeight ?? videoHeight, stop() {} };
  }
  function sourceRect() {
    const { videoWidth: width, videoHeight: height } = video;
    if (!cropped) return { x: 0,y: 0,width,height };
    const r = target(settings);
    if (!r) throw Error(label("missing"));
    return { x:r.x*width/innerWidth, y:r.y*height/innerHeight,
      width:r.width*width/innerWidth, height:r.height*height/innerHeight };
  }
  const initial = sourceRect();
  const even = n => Math.max(2,Math.floor(Math.round(n)/2)*2);
  const [width,height] = resolution === "source" ? [even(initial.width),even(initial.height)] : resolution.split("x").map(Number);
  const output = document.createElement("canvas");
  output.width = width;
  output.height = height;
  const ctx = output.getContext("2d", { alpha: false, desynchronized: true });
  if (!ctx) throw Error(label("unsupported"));
  ctx.imageSmoothingQuality = "high";
  let last, callback, timer, stopped = false;
  function draw() {
    const args = frame(sourceRect(),width,height,scaling);
    if (scaling === "contain") ctx.fillRect(0,0,width,height);
    ctx.drawImage(video,...args);
    last = performance.now();
  }
  draw();
  const result = output.captureStream(frameRate);
  function stop() {
    stopped = true;
    clearInterval(timer);
    if (callback != null) video.cancelVideoFrameCallback?.(callback);
    for (const track of result.getTracks()) track.stop();
    output.width = output.height = 2;
  }
  function update() {
    if (stopped) return;
    try { draw(); } catch (e) { stopped = true; failed(e); }
  }
  function next() {
    update();
    if (!stopped) callback = video.requestVideoFrameCallback(next);
  }
  try {
    for (const track of stream.getAudioTracks()) {
      if (track.readyState === "live") result.addTrack(track.clone());
    }
    if (video.requestVideoFrameCallback) callback = video.requestVideoFrameCallback(next);
    timer = setInterval(() => {
      if (callback == null || performance.now()-last >= 1500/frameRate) update();
    },1000/frameRate);
    return { stream: result,width,height,stop };
  } catch (e) {
    stop();
    throw e;
  }
}

export function filename(prefix, mime, date = new Date()) {
  const ext = /mp4/i.test(mime) ? "mp4" : /ogg/i.test(mime) ? "ogv" : "webm";
  const stamp = new Date(date.getTime()-date.getTimezoneOffset()*60000).toISOString()
    .slice(0,-1).replace("T","_").replace(/[:.]/g,"-");
  return `${prefix}_${stamp}.${ext}`;
}

export async function saveVideo(settings, Picker, chunks, mime, ms, size) {
  let blob = new Blob(chunks, { type: mime });
  if (!blob.size) throw Error(label("empty"));
  if (/webm/i.test(mime)) {
    try {
      blob = await fixWebmDuration(blob, ms);
    } catch (error) { console.warn(error); }
  }
  const name = filename(settings.filenamePrefix,mime);
  let path;
  if (settings.saveMode === "upload") {
    const { source, path: folder, bucket } = settings.destination;
    try {
      if (!canUpload(Picker)) throw Error(label("uploadFailed"));
      const file = new File([blob],name,{ type: mime });
      const result = await Picker.upload(source,folder,file,bucket ? { bucket } : {},{ notify:false });
      if (!result || result.error) throw Error(result?.error || label("uploadFailed"));
      path = result.path || result.url || `${folder}/${name}`;
    } catch (error) {
      console.warn(error);
      ui.notifications.warn(escape(label("uploadFailed")));
    }
  }
  if (!path) {
    const link = document.createElement("a");
    const url = URL.createObjectURL(blob);
    link.href = url;
    link.download = name;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url),60000);
    ui.notifications.info(escape(label("downloaded",{ size, mb:(blob.size/1048576).toFixed(1) })));
    return;
  }
  ui.notifications.info(escape(label("saved",{ size,path })));
  if (settings.copyPath) {
    try { await navigator.clipboard.writeText(path); }
    catch { ui.notifications.warn(escape(label("copyFailed"))); }
  }
  if (settings.postToChat) {
    try {
      await ChatMessage.create({ user:game.user.id, speaker:ChatMessage.getSpeaker(),
        content: `<video src="${escape(path)}" controls preload="metadata" style="width:100%;max-height:320px"></video>
          <small>${escape(size)} · ${duration(ms)}</small>` });
    } catch (error) {
      console.warn(error);
      ui.notifications.warn(escape(label("chatFailed")));
    }
  }
}
