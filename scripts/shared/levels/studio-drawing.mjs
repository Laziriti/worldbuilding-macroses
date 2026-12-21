import { input, status, text, fail } from "./studio-ui.mjs";

function surface(w, h, read = false) {
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d", { willReadFrequently: read });
  if (!ctx) fail("canvas");
  return ctx;
}

function drawing({ root, dialog, command, remember, prefs, a, b, w, h }) {
  const ep = prefs.editor ?? {};
  const viewport = root.querySelector(".nls-viewport");
  const stage = document.createElement("div");
  const display = surface(w, h), overlay = surface(w, h), layer = surface(w, h);
  const cut = surface(w, h), shape = surface(w, h, true);
  overlay.canvas.tabIndex = 0;
  stage.append(display.canvas, overlay.canvas);
  viewport.append(stage);
  const pixels = layer.createImageData(w, h);
  const n = w * h, limit = Math.min(20, Math.floor(64 * 1024 ** 2 / n));
  const undo = [], redo = [];
  let mask = new Uint8Array(n), count = 0;
  let dirty = true, viewDirty = true, frame, closed = false;
  let gesture, hover, inverted = false, polygon = [], polygonBit;
  let zoom = 1, auto = ep.fit ?? true, fullscreen = false;
  const alive = () => !closed && root.isConnected;
  const busy = () => !!root.dataset.busy;
  const settings = {};
  for (const key of ["tool", "mode", "view"]) {
    const buttons = [...root.querySelectorAll(`[data-${key}]`)];
    const saved = ep[key === "mode" ? "action" : key];
    settings[key] = buttons.some(b => b.dataset[key] === saved) ? saved : buttons[0].dataset[key];
    for (const btn of buttons) btn.onclick = () => {
      if (gesture) return;
      if (key === "tool") cancel();
      choose(key, btn.dataset[key]);
      if (key === "mode") polygonBit = bit(false);
    };
    highlight(key);
  }
  function highlight(key) {
    for (const btn of root.querySelectorAll(`[data-${key}]`)) {
      btn.setAttribute("aria-pressed", String(settings[key] === btn.dataset[key]));
    }
  }
  function choose(key, value) {
    settings[key] = value;
    remember(`editor.${key === "mode" ? "action" : key}`, value);
    highlight(key);
    viewDirty = true;
    redraw();
  }
  const bit = shift => Number((settings.mode === "cut") !== shift);
  function ready() {
    if (gesture || polygon.length) fail("finishFirst");
  }
  function snapshot() {
    undo.push(mask.slice());
    if (undo.length > limit) undo.shift();
    redo.length = 0;
  }
  function changed() {
    dirty = viewDirty = true;
    redraw();
  }
  function edit(fn, showOverlay = true) {
    ready();
    snapshot();
    fn(mask);
    if (showOverlay) choose("view", "overlay");
    changed();
  }
  function cancel() {
    polygon = [];
    if (gesture?.kind === "shape") release();
    redraw();
  }
  function history(from, to) {
    if (busy()) return;
    if (polygon.length || gesture?.kind === "shape") return cancel();
    if (gesture || !from.length) return;
    to.push(mask);
    mask = from.pop();
    changed();
  }
  function selection() {
    if (dirty) {
      count = 0;
      for (let i = 0; i < n; i++) {
        count += mask[i];
        pixels.data[i * 4] = 255;
        pixels.data[i * 4 + 1] = 45;
        pixels.data[i * 4 + 2] = 75;
        pixels.data[i * 4 + 3] = mask[i] * 255;
      }
      layer.putImageData(pixels, 0, 0);
      cut.clearRect(0, 0, w, h);
      cut.drawImage(a.canvas, 0, 0);
      cut.globalCompositeOperation = "destination-out";
      cut.drawImage(layer.canvas, 0, 0);
      cut.globalCompositeOperation = "source-over";
      root.querySelector(".nls-stats").textContent = text("stats", {
        percent: (100 * count / n).toFixed(2), undo: undo.length, limit, redo: redo.length
      });
      dirty = false;
    }
    return { mask, layer: layer.canvas, percent: count * 100 / n };
  }
  function render() {
    frame = null;
    if (!alive()) return;
    if (dirty) selection();
    const { view, tool } = settings;
    if (viewDirty) {
      display.clearRect(0, 0, w, h);
      if (view === "composite") display.drawImage(b.canvas, 0, 0);
      display.drawImage(["original", "overlay"].includes(view) ? a.canvas : cut.canvas, 0, 0);
      if (view === "overlay") {
        display.globalAlpha = 0.48;
        display.drawImage(layer.canvas, 0, 0);
        display.globalAlpha = 1;
      }
      viewDirty = false;
    }
    overlay.clearRect(0, 0, w, h);
    if (busy()) return;
    const value = polygon.length ? polygonBit : gesture?.value ?? bit(inverted);
    overlay.strokeStyle = value ? "#ff516d" : "#58f09b";
    overlay.fillStyle = value ? "#ff37552e" : "#37f0872e";
    overlay.setLineDash([6 / zoom, 4 / zoom]);
    overlay.lineWidth = 1.5 / zoom;
    if (polygon.length || gesture?.kind === "shape") {
      trace(overlay, hover);
      overlay.fill("evenodd");
      overlay.stroke();
      overlay.fillStyle = "white";
      for (const p of polygon) {
        overlay.beginPath();
        overlay.arc(p.x, p.y, 3 / zoom, 0, 2 * Math.PI);
        overlay.fill();
      }
      if (tool === "circle") {
        const { x, y } = gesture.start;
        overlay.beginPath();
        overlay.moveTo(x, y);
        overlay.lineTo(hover.x, hover.y);
        overlay.stroke();
      }
    } else if (hover && !gesture && ["round", "square"].includes(tool)) {
      overlay.beginPath();
      if (tool === "round") overlay.arc(hover.x, hover.y, radius, 0, 2 * Math.PI);
      else overlay.rect(hover.x - radius, hover.y - radius, 2 * radius, 2 * radius);
      overlay.stroke();
    }
  }
  function redraw() {
    if (!frame && alive()) frame = requestAnimationFrame(render);
  }

  function setZoom(value, event, manual = true) {
    const r = viewport.getBoundingClientRect();
    const x = event ? event.clientX - r.left - viewport.clientLeft : viewport.clientWidth / 2;
    const y = event ? event.clientY - r.top - viewport.clientTop : viewport.clientHeight / 2;
    const dx = (viewport.scrollLeft + x) / zoom, dy = (viewport.scrollTop + y) / zoom;
    zoom = Math.max(0.05, Math.min(16, value || 1));
    stage.style.width = `${zoom * w}px`;
    stage.style.height = `${zoom * h}px`;
    viewport.scrollLeft = zoom * dx - x;
    viewport.scrollTop = zoom * dy - y;
    input(root, "zoom").value = zoom * 100;
    root.querySelector(".nls-percent").textContent = `${Math.round(zoom * 100)}%`;
    if (manual) {
      auto = false;
      remember("editor.fit", false);
      remember("editor.zoom", zoom);
    }
    redraw();
  }
  function fit() {
    if (auto && alive() && !gesture) {
      setZoom(Math.min((viewport.clientWidth - 4) / w, (viewport.clientHeight - 4) / h), null, false);
      viewport.scrollLeft = viewport.scrollTop = 0;
    }
  }
  function toggle(full) {
    fullscreen = full;
    dialog.element.classList.toggle("wb-nls-full", full);
    root.querySelector("[data-cmd=fullscreen]").textContent = text(full ? "window" : "fullscreen");
  }
  let radius = 18;
  function setRadius(value) {
    radius = Math.max(1, Math.min(300, Math.round(value) || 1));
    input(root, "brush").value = input(root, "brushRange").value = radius;
    remember("editor.radius", radius);
    redraw();
  }
  for (const k of ["brush", "brushRange"]) input(root, k).oninput = e => {
    if (e.target.value) setRadius(e.target.value);
  };
  input(root, "zoom").oninput = e => setZoom(e.target.value / 100);
  command("fullscreen", () => { toggle(!fullscreen); remember("editor.fullscreen", fullscreen); });
  command("fit", () => { auto = true; remember("editor.fit", true); fit(); });
  command("clear", () => { cancel(); if (!gesture) edit(m => m.fill(0)); });
  command("undo", () => history(undo, redo));
  command("redo", () => history(redo, undo));
  command("cancel", cancel);
  command("finish", finish);

  function trace(ctx, end) {
    ctx.beginPath();
    if (polygon.length) {
      ctx.moveTo(polygon[0].x, polygon[0].y);
      for (const p of polygon.slice(1)) ctx.lineTo(p.x, p.y);
      if (end) ctx.lineTo(end.x, end.y);
      ctx.closePath();
    } else {
      const { x, y } = gesture.start;
      if (settings.tool === "circle") ctx.arc(x, y, Math.hypot(end.x - x, end.y - y), 0, 2 * Math.PI);
      else ctx.rect(x, y, end.x - x, end.y - y);
    }
  }
  function commit(value, end) {
    shape.clearRect(0, 0, w, h);
    trace(shape, end);
    shape.fill("evenodd");
    const data = shape.getImageData(0, 0, w, h).data;
    snapshot();
    for (let i = 0; i < n; i++) if (data[i * 4 + 3] >= 128) mask[i] = value;
    changed();
  }
  function finish() {
    if (busy() || gesture) return;
    if (polygon.length < 3) return status(root, text("three"));
    commit(polygonBit);
    polygon = [];
  }
  function brush(end) {
    const { last, value, r } = gesture;
    const dx = end.x - last.x, dy = end.y - last.y;
    const steps = Math.max(1, Math.ceil(Math.hypot(dx, dy) / Math.max(0.5, r / 3)));
    for (let step = 1; step <= steps; step++) {
      const cx = last.x + dx * step / steps, cy = last.y + dy * step / steps;
      for (let y = Math.max(0, Math.ceil(cy - r - 0.5)); y <= Math.min(h - 1, cy + r - 0.5); y++) {
        const span = settings.tool === "square" ? r : Math.sqrt(Math.max(0, r * r - (y + 0.5 - cy) ** 2));
        const left = Math.max(0, Math.ceil(cx - span - 0.5)), right = Math.min(w, Math.floor(cx + span - 0.5) + 1);
        if (left < right) mask.fill(value, y * w + left, y * w + right);
      }
    }
    gesture.last = end;
    changed();
  }
  function point(e) {
    const rect = stage.getBoundingClientRect();
    return { x: (e.clientX - rect.left) / zoom, y: (e.clientY - rect.top) / zoom };
  }
  function release() {
    const id = gesture.id;
    gesture = null;
    if (viewport.hasPointerCapture(id)) viewport.releasePointerCapture(id);
    overlay.canvas.style.cursor = "";
    redraw();
  }
  viewport.oncontextmenu = e => e.preventDefault();
  viewport.addEventListener("wheel", e => {
    if (!e.altKey) return;
    e.preventDefault();
    e.stopPropagation();
    if (busy() || gesture) return;
    const dy = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? viewport.clientHeight : 1);
    setZoom(zoom * Math.exp(-Math.max(-500, Math.min(500, dy)) * 0.002), e);
    hover = point(e);
  }, { passive: false });
  viewport.onpointerdown = e => {
    if (busy() || gesture || (e.button !== 2 && (e.button !== 0 || e.target !== overlay.canvas))) return;
    e.preventDefault();
    e.stopPropagation();
    overlay.canvas.focus({ preventScroll: true });
    const id = e.pointerId;
    if (e.button === 2) {
      gesture = { id, kind: "pan", x: e.clientX + viewport.scrollLeft, y: e.clientY + viewport.scrollTop };
      overlay.canvas.style.cursor = "grabbing";
      hover = null;
    } else {
      if (settings.view === "original") choose("view", "overlay");
      const p = hover = point(e), value = bit(e.shiftKey);
      if (settings.tool === "polygon") {
        if (!polygon.length) polygonBit = value;
        const distance = q => Math.hypot(p.x - q.x, p.y - q.y);
        if (polygon.length >= 3 && distance(polygon[0]) < 8 / zoom) return finish();
        if (!polygon.length || distance(polygon.at(-1)) > 0.25) polygon.push(p);
        return redraw();
      }
      if (["round", "square"].includes(settings.tool)) {
        snapshot();
        gesture = { id, kind: "brush", last: p, value, r: radius };
        brush(p);
      } else gesture = { id, kind: "shape", start: p, value };
    }
    viewport.setPointerCapture(id);
    redraw();
  };
  viewport.onpointermove = e => {
    if (busy() || (gesture && gesture.id !== e.pointerId)) return;
    if (gesture?.kind === "pan") {
      viewport.scrollLeft = gesture.x - e.clientX;
      viewport.scrollTop = gesture.y - e.clientY;
      return;
    }
    hover = point(e);
    inverted = e.shiftKey;
    if (gesture?.kind === "brush") brush(hover);
    redraw();
  };
  viewport.onpointerup = e => {
    if (gesture?.id !== e.pointerId) return;
    if (gesture.kind === "brush") brush(point(e));
    if (gesture.kind === "shape") commit(gesture.value, point(e));
    release();
  };
  viewport.onlostpointercapture = viewport.onpointercancel = e => {
    if (gesture?.id === e.pointerId) release();
  };
  viewport.onpointerleave = () => { if (!gesture) { hover = null; redraw(); } };
  overlay.canvas.ondblclick = () => { if (polygon.length) finish(); };
  dialog.element.addEventListener("keydown", e => {
    if (busy() || e.target.closest("input,textarea,select")) return;
    if (e.key === "Escape" && (polygon.length || gesture?.kind === "shape")) cancel();
    else if (e.key === "Enter" && polygon.length) finish();
    else if ((e.ctrlKey || e.metaKey) && ["KeyZ", "KeyY"].includes(e.code)) {
      if (e.code === "KeyY" || e.shiftKey) history(redo, undo);
      else history(undo, redo);
    } else if (["BracketLeft", "BracketRight"].includes(e.code)) {
      setRadius(radius + (e.code === "BracketLeft" ? -1 : 1) * Math.max(1, Math.round(radius / 10)));
    } else return;
    e.preventDefault();
    e.stopImmediatePropagation();
  }, true);
  const observer = new ResizeObserver(fit);
  observer.observe(viewport);
  dialog.addEventListener("close", () => {
    closed = true;
    observer.disconnect();
    cancelAnimationFrame(frame);
  });
  toggle(ep.fullscreen ?? true);
  setRadius(ep.radius ?? 18);
  if (auto) fit();
  else setZoom(ep.zoom ?? 1, null, false);
  return { ready, selection, edit, alive, redraw };
}

export { drawing, surface };
