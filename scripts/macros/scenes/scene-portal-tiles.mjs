import { MODULE_ID } from "../../shared/core/module.mjs";
import {
  MATT, GRAPH, defaults, portalOptions, savedGraph, levels, connect, snapshot,
  restoreGraph, clampZoom, planPortals, applyPortals
} from "../../shared/scene-portals.mjs";
import { markup, refreshCards, draw, msg, label, escape, W, H } from "./scene-portal-view.mjs";

let active;
const modes = ["select", "link", "bilink", "unlink"];
const report = error => {
  console.error(MODULE_ID, error);
  ui.notifications.error(label("error", { message: error.message }));
};

async function chooseLevel(scene, current) {
  const list = levels(scene);
  if (!list.length) throw new Error(msg("missingLevel"));
  if (list.length === 1) return list[0];
  const canvas = globalThis.canvas;
  const initial = current ?? (canvas?.scene?.id === scene.id ? canvas.level?.id ?? canvas.level?._id : null);
  const id = await foundry.applications.api.DialogV2.prompt({
    window: { title: msg("level") },
    content: `<p>${label("choose", { name: scene.name })}</p><select name="levelId">
      ${list.map(l => `<option value="${escape(l.id)}" ${l.id === initial ? "selected" : ""}>
        ${escape(l.name)} (${escape(l.elevation?.bottom ?? "?")} — ${escape(l.elevation?.top ?? "?")})
      </option>`).join("")}</select>`,
    ok: { label: msg("accept"), callback: (_, button) => button.form.elements.levelId.value },
    rejectClose: false
  });
  return list.find(l => l.id === id);
}

function confirmAction(key, content) {
  return foundry.applications.api.DialogV2.confirm({
    window: { title: msg(key) }, content: `<p>${content}</p>`,
    yes: { label: msg(key), default: false }, no: { default: true }, rejectClose: false
  });
}

function createEditor(root) {
  const board = root.querySelector(".sp-board");
  const file = root.querySelector('[type="file"]');
  const status = text => { root.querySelector('[role="status"]').textContent = text; };
  const controls = Object.entries(defaults).map(([key, value]) => ({
    key, field: root.querySelector(`[name="${key}"]`), prop: typeof value === "boolean" ? "checked" : "value"
  }));
  const state = { mode: "select" };
  const undo = [], redo = [];
  let graph = restoreGraph({ nodes: [] }, game.scenes);
  let busy = false, closed = false, dirty = false, drag, frame, timer;
  let saving = Promise.resolve();

  function render() {
    if (closed || frame) return;
    frame = requestAnimationFrame(() => {
      frame = null;
      draw(board, graph, state);
      const disabled = { undo: !undo.length, redo: !redo.length, level: !state.selected, remove: !state.selected };
      for (const button of root.querySelectorAll("[data-op]")) {
        const op = button.dataset.op;
        button.disabled = busy || !!disabled[op];
        if (modes.includes(op)) button.setAttribute("aria-pressed", String(op === state.mode));
      }
      root.querySelector(".sp-count").textContent = msg("counts", { scenes: graph.nodes.size, links: graph.connections.length });
    });
  }

  function mode(name) {
    state.mode = board.dataset.mode = name;
    state.source = state.edge = state.selected = null;
    status(msg(name + "Hint"));
    render();
  }

  function save() {
    clearTimeout(timer);
    const data = snapshot(graph);
    dirty = false;
    const write = saving.catch(() => {}).then(() => game.user.setFlag(MODULE_ID, GRAPH, data));
    saving = write;
    write.catch(() => { if (saving === write) dirty = true; });
    return saving;
  }

  function changed() {
    dirty = true;
    clearTimeout(timer);
    timer = setTimeout(() => save().catch(report), 500);
    render();
  }

  function remember(before = snapshot(graph)) {
    undo.push(before);
    if (undo.length > 50) undo.shift();
    redo.length = 0;
  }

  function restore(next) {
    graph = next;
    for (const { key, field, prop } of controls) field[prop] = graph.options[key];
    refreshCards(root, graph.nodes);
    mode("select");
    if (graph.missing) ui.notifications.warn(msg("missing", { count: graph.missing }));
  }

  function load() {
    const data = savedGraph(game.user, game.system?.id);
    const next = restoreGraph(data ?? { nodes: [] }, game.scenes);
    clearTimeout(timer);
    dirty = false;
    undo.length = redo.length = 0;
    restore(next);
  }

  function removeNode(id) {
    graph.nodes.delete(id);
    graph.connections = graph.connections.filter(e => e.from !== id && e.to !== id);
    refreshCards(root, graph.nodes);
    mode("select");
    changed();
  }

  function removeEdge(id) {
    remember();
    graph.connections = graph.connections.filter(e => e.id !== id);
    state.edge = null;
    changed();
  }

  function fit() {
    const nodes = [...graph.nodes.values()];
    const xs = nodes.map(n => n.x), ys = nodes.map(n => n.y);
    const w = board.clientWidth, h = board.clientHeight;
    if (nodes.length) {
      const l = Math.min(...xs), r = Math.max(...xs), top = Math.min(...ys), bottom = Math.max(...ys);
      const zoom = Math.max(0.2, Math.min(2, (w - 96) / (r - l + W), (h - 110) / (bottom - top + H)));
      graph.camera = { x: (w - (l + r) * zoom) / 2, y: (h - (top + bottom) * zoom) / 2, zoom };
    } else graph.camera = { x: w / 2, y: h / 2, zoom: 1 };
    changed();
  }

  async function sync(purge) {
    if (!game.user.isGM) throw new Error(msg("gm"));
    if (!purge && !game.modules.get(MATT)?.active) throw new Error(msg("matt"));
    if (!purge && !graph.connections.length) return ui.notifications.warn(msg("empty"));
    const plan = planPortals({ scenes: game.scenes, systemId: game.system?.id, graph, removeAll: purge });
    const updated = plan.writes.filter(w => w.data._id).length;
    const removed = Array.from(plan.removals.values()).reduce((sum, ids) => sum + ids.length, 0);
    const summary = label("plan", { created: plan.writes.length - updated, updated, skipped: plan.skipped, removed });
    const warning = purge || removed ? label("danger") : "";
    const details = purge ? "" : label("access") + (graph.options.relocate ? " " + label("relocate") : "");
    if (!await confirmAction(purge ? "purge" : "sync", [summary, details, warning].filter(Boolean).join("<br><br>"))) return;
    if (closed || !game.user.isGM) return;
    const result = await applyPortals(plan, (a, b) => status(msg("name", { from: a.name, to: b.name })));
    const text = msg("result", { ...result, errors: result.errors.length });
    status(text);
    if (result.errors.length) {
      console.table(result.errors);
      ui.notifications.warn(text);
    } else ui.notifications.info(text);
    if (!purge && !closed) await save();
  }

  async function action(op) {
    if (modes.includes(op)) return mode(op);
    const node = graph.nodes.get(state.selected);
    switch (op) {
      case "undo":
      case "redo": {
        const [from, to] = op === "undo" ? [undo, redo] : [redo, undo];
        if (!from.length) return;
        to.push(snapshot(graph));
        restore(restoreGraph(from.pop(), game.scenes));
        return changed();
      }
      case "level": {
        if (!node) return;
        const level = await chooseLevel(node.scene, node.level.id);
        if (!level || closed || node.level.id === level.id) return;
        remember();
        node.level = level;
        refreshCards(root, graph.nodes);
        return changed();
      }
      case "remove":
        if (state.edge) return removeEdge(state.edge);
        if (node && await confirmAction("remove", label("removeText", { name: node.scene.name })) && !closed) {
          remember();
          removeNode(node.scene.id);
        }
        return;
      case "clear":
        if (graph.nodes.size && await confirmAction("clear", label("clearText")) && !closed) {
          remember();
          restore(restoreGraph({ nodes: [], options: graph.options }, game.scenes));
          changed();
        }
        return;
      case "layout": {
        if (!graph.nodes.size) return;
        remember();
        const radius = Math.max(230, graph.nodes.size * 55);
        let i = 0;
        for (const n of graph.nodes.values()) {
          const angle = 2 * Math.PI * i++ / graph.nodes.size;
          n.x = radius * Math.cos(angle);
          n.y = radius * Math.sin(angle);
        }
        return fit();
      }
      case "fit": return fit();
      case "save": await save(); return status(msg("saved"));
      case "load": await saving.catch(() => {}); load(); return status(msg("loaded"));
      case "export": {
        const link = document.createElement("a");
        link.href = URL.createObjectURL(new Blob([JSON.stringify(snapshot(graph), null, 2)], { type: "application/json" }));
        link.download = `matt-scene-portals-${Date.now()}.json`;
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 1000);
        return;
      }
      case "import": return file.click();
      case "purge":
      case "sync": return sync(op === "purge");
    }
  }

  async function run(task) {
    if (busy || closed || drag) return;
    busy = true;
    root.querySelector("aside").inert = true;
    render();
    try { await task(); }
    catch (error) { report(error); }
    finally {
      busy = false;
      root.querySelector("aside").inert = false;
      render();
    }
  }

  root.addEventListener("click", event => {
    const op = event.target.closest("[data-op]")?.dataset.op;
    if (op) run(() => action(op));
  });
  root.querySelector("aside").addEventListener("change", () => {
    remember();
    graph.options = portalOptions(Object.fromEntries(controls.map(({ key, field, prop }) => [key, field[prop]])));
    for (const { key, field, prop } of controls) field[prop] = graph.options[key];
    changed();
  });
  file.addEventListener("change", () => run(async () => {
    const selected = file.files[0];
    file.value = "";
    if (!selected) return;
    const next = restoreGraph(JSON.parse(await selected.text()), game.scenes);
    if (closed) return;
    remember();
    restore(next);
    await save();
    status(msg("loaded"));
  }));

  function point(event) {
    const rect = board.getBoundingClientRect();
    const { x, y, zoom } = graph.camera;
    return { x: (event.clientX - rect.left - x) / zoom, y: (event.clientY - rect.top - y) / zoom };
  }

  board.addEventListener("dragover", event => {
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
  });
  board.addEventListener("drop", event => {
    event.preventDefault();
    event.stopPropagation();
    run(async () => {
      let data;
      for (const mime of ["application/json", "text/plain"]) {
        try { data = JSON.parse(event.dataTransfer.getData(mime)); } catch { continue; }
        if (data?.type === "Scene") break;
      }
      const id = data?.uuid ? /^Scene\.([^.]+)$/.exec(data.uuid)?.[1] : data?.id;
      const scene = data?.type === "Scene" && id && game.scenes.get(id);
      if (!scene) return ui.notifications.warn(msg("world"));
      if (graph.nodes.has(id)) return ui.notifications.warn(msg("duplicate"));
      const coords = point(event);
      const level = await chooseLevel(scene);
      if (!level || closed || !game.scenes.has(id)) return;
      remember();
      graph.nodes.set(id, { scene, level, ...coords });
      refreshCards(root, graph.nodes);
      mode("select");
      state.selected = id;
      board.focus();
      changed();
    });
  });

  const nodeAt = event => event.target.closest("[data-node]")?.dataset.node;
  board.addEventListener("pointerdown", event => {
    if (busy || drag || ![0, 1].includes(event.button)) return;
    event.preventDefault();
    board.focus();
    const id = nodeAt(event), edge = event.target.closest("[data-edge]")?.dataset.edge;
    const pan = event.button === 1 || state.space;
    if (!pan && state.mode === "unlink") {
      if (edge) removeEdge(edge);
      return;
    }
    if (!pan && state.mode !== "select") {
      if (!id) return;
      state.pointer = point(event);
      if (!state.source) {
        state.source = id;
        status(msg("target"));
      } else {
        const before = snapshot(graph);
        if (connect(graph.connections, state.source, id, state.mode === "bilink")) {
          remember(before);
          changed();
        } else if (state.source !== id) ui.notifications.warn(msg("duplicate"));
        mode(state.mode);
      }
      return render();
    }
    if (!pan) {
      state.selected = id;
      state.edge = edge;
      render();
      if (edge) return;
    }
    const node = !pan && graph.nodes.get(id);
    const { x, y } = node || graph.camera;
    drag = { id: event.pointerId, node, x, y, startX: event.clientX, startY: event.clientY,
      before: node && snapshot(graph) };
    board.setPointerCapture(event.pointerId);
  });
  board.addEventListener("pointermove", event => {
    if (drag?.id === event.pointerId) {
      const zoom = drag.node ? graph.camera.zoom : 1;
      const obj = drag.node || graph.camera;
      obj.x = drag.x + (event.clientX - drag.startX) / zoom;
      obj.y = drag.y + (event.clientY - drag.startY) / zoom;
      render();
    } else if (state.source) {
      state.pointer = point(event);
      render();
    }
  });
  function release(event) {
    if (!drag || drag.id !== event.pointerId) return;
    const obj = drag.node || graph.camera;
    if (obj.x !== drag.x || obj.y !== drag.y) {
      if (drag.node) remember(drag.before);
      changed();
    }
    drag = null;
  }
  for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) board.addEventListener(type, release);
  board.addEventListener("wheel", event => {
    event.preventDefault();
    if (busy || drag) return;
    const p = point(event), c = graph.camera;
    const zoom = clampZoom(c.zoom * Math.exp(-event.deltaY * 0.0015));
    c.x += p.x * (c.zoom - zoom);
    c.y += p.y * (c.zoom - zoom);
    c.zoom = zoom;
    changed();
  }, { passive: false });
  board.addEventListener("dblclick", event => {
    const node = graph.nodes.get(nodeAt(event));
    if (node && state.mode === "select") run(() => node.scene.view());
  });
  board.addEventListener("contextmenu", event => {
    event.preventDefault();
    const id = nodeAt(event);
    if (id) run(() => {
      mode("select");
      state.selected = id;
      return action("level");
    });
  });
  root.addEventListener("keydown", event => {
    if (event.target.closest("input,select,textarea,[contenteditable]")) return;
    const op = (event.ctrlKey || event.metaKey)
      ? { KeyZ: event.shiftKey ? "redo" : "undo", KeyY: "redo", KeyS: "save" }[event.code]
      : { Delete: "remove", Backspace: "remove", KeyF: "fit", Escape: "select", Space: "space" }[event.code];
    if (!op || (op === "space" && event.target !== board)) return;
    event.preventDefault();
    event.stopPropagation();
    if (op === "space") state.space = true;
    else run(() => action(op));
  });
  board.addEventListener("keyup", event => { if (event.code === "Space") state.space = false; });
  board.addEventListener("blur", () => { state.space = false; });

  try { load(); }
  catch (error) { restore(graph); report(error); }
  const hook = Hooks.on("deleteScene", scene => {
    if (graph.nodes.has(scene.id)) {
      drag = null;
      removeNode(scene.id);
    }
  });
  return () => {
    closed = true;
    Hooks.off("deleteScene", hook);
    cancelAnimationFrame(frame);
    clearTimeout(timer);
    return dirty ? save().catch(report) : saving.catch(() => {});
  };
}

export async function scenePortalTiles() {
  const { ApplicationV2, DialogV2 } = globalThis.foundry?.applications?.api ?? {};
  if (!globalThis.game?.user?.isGM || !game.scenes || !ApplicationV2 || !DialogV2) {
    ui.notifications.error(msg(globalThis.game?.user?.isGM ? "unavailable" : "gm"));
    return null;
  }
  if (active) {
    await active.maximize?.();
    active.bringToFront?.();
    return active;
  }
  class ScenePortalManager extends ApplicationV2 {
    static DEFAULT_OPTIONS = {
      id: "wb-scene-portal-tiles",
      window: { title: msg("title"), icon: "fa-solid fa-route", resizable: true, minimizable: true },
      position: { width: Math.min(1180, window.innerWidth - 24), height: Math.min(800, window.innerHeight - 24) }
    };
    async _renderHTML() { return this.root ??= markup(); }
    _replaceHTML(result, content) { content.replaceChildren(result); }
    _onRender(context, options) {
      super._onRender(context, options);
      this.disposeEditor ??= createEditor(this.root);
    }
    async close(options) {
      const result = await super.close(options);
      if (active === this) active = null;
      await this.disposeEditor?.();
      return result;
    }
  }
  const app = active = new ScenePortalManager();
  try {
    await app.render({ force: true });
    return app;
  } catch (error) {
    active = null;
    report(error);
    return null;
  }
}
