import { t } from "../../shared/core/i18n.mjs";
import { wallRooms } from "../../shared/walls/wall-rooms.mjs";
import { pickRoom } from "../../shared/walls/room-picker.mjs";

const storage = "room-region-macro-settings-v3";
const text = (key, data) => t("rr_" + key, data);
const escape = value => foundry.utils.escapeHTML(String(value));
let running = false;

function snapshot(scene) {
  const { width, height } = scene.dimensions;
  const walls = scene.walls.contents.map(w => ({ c: w.c, levels: Array.from(w.levels ?? []) }));
  const levels = (scene.levels?.contents ?? []).map(({ id, name, elevation: { bottom, top } }) =>
    ({ id, name, bottom, top })).sort((a, b) => a.bottom - b.bottom);
  return { width, height, walls, levels };
}

function levelWalls(walls, level) {
  return level ? walls.filter(w => !w.levels.length || w.levels.includes(level.id)) : walls;
}

function analyze({ width, height, walls, levels }) {
  const analyzeWalls = list => ({ walls: list.length, ...wallRooms(list, width * height) });
  const combined = analyzeWalls(walls);
  const groups = levels.map(level => {
    const list = levelWalls(walls, level);
    return { level, ...(list.length === walls.length ? combined : analyzeWalls(list)) };
  });
  return { combined, groups };
}

function choose(Dialog, combined, groups) {
  let saved;
  try { saved = JSON.parse(localStorage.getItem(storage)); } catch {}
  const stats = group => escape(text("stats", { ...group, rooms: group.rooms.length }));
  const levelName = ({ name, bottom, top }) => name + " (" + bottom + " → " + top + ")";
  function select(name, label, options) {
    const items = options.map(([value, title]) =>
      `<option value="${escape(value)}" ${saved?.[name] === value ? "selected" : ""}>${escape(title)}</option>`);
    return `<label>${escape(label)}<select name="${name}">${items.join("")}</select></label>`;
  }
  const fields = groups.length ? [
    select("targetMode", t("ls_targetMode"), [["all", t("ls_all")], ["single", t("ls_single")], ["none", text("none")]]),
    select("targetLevel", t("ls_targetLevel"), groups.map(({ level }) => [level.id, levelName(level)])),
    select("elevationRange", t("lm_surfaceRange"), ["full", "bottom", "top"].map(k => [k, t("lm_surfaceRange_" + k)])),
    "<ul>" + groups.map(g => `<li>${escape(levelName(g.level))} — ${stats(g)}</li>`).join("") + "</ul>"
  ].join("") : "";
  return Dialog.wait({
    window: { title: text("title"), icon: "fas fa-vector-square" }, position: { width: 540 },
    rejectClose: false,
    content: `<div class="wb-level-migration wb-surfaces">
      <strong>${escape(text("combined"))} — ${stats(combined)}</strong>${fields}</div>`,
    render(event, dialog) {
      if (!groups.length) return;
      const root = (dialog ?? event.target).element;
      const mode = root.querySelector('[name="targetMode"]');
      function update() {
        root.querySelector('[name="targetLevel"]').closest("label").hidden = mode.value !== "single";
        root.querySelector('[name="elevationRange"]').closest("label").hidden = mode.value === "none";
      }
      mode.addEventListener("change", update);
      update();
    },
    buttons: ["rooms", "street", "both"].map(createType => ({
      action: createType, label: text(createType), default: createType === (saved?.createType ?? "rooms"),
      callback: (_, button) => {
        const fields = button.form.elements;
        return { createType, targetMode: fields.targetMode?.value ?? "none",
          targetLevel: fields.targetLevel?.value ?? "", elevationRange: fields.elevationRange?.value ?? "full" };
      }
    }))
  });
}

function regions({ level, rooms }, { createType, elevationRange, byClick }, outer) {
  if (!rooms.length) return [];
  const prefix = level ? "[" + level.name + "] " : "";
  const base = { alpha: 0.25, levels: level ? [level.id] : [] };
  if (level) base.elevation = {
    bottom: elevationRange === "top" ? level.top : level.bottom,
    top: elevationRange === "bottom" ? level.bottom : level.top, topInclusive: true
  };
  const data = [];
  if (createType !== "rooms") {
    data.push({ ...base, name: prefix + text("outside"), color: "#00ccff",
      shapes: [{ type: "polygon", points: outer },
        ...rooms.map(({ points }) => ({ type: "polygon", points, hole: true }))] });
  }
  if (createType !== "street") {
    rooms.forEach(({ points, area }, i) => data.push({ ...base,
      name: prefix + (byClick ? text("singleRoom") : text("room", { number: i + 1, area: Math.round(area) })), color: "#00ff00",
      shapes: [{ type: "polygon", points }] }));
  }
  return data;
}

async function batchSelection(input, Dialog) {
  const { combined, groups } = analyze(input);
  if (!combined.rooms.length && !groups.some(g => g.rooms.length)) return { targets: [] };
  const settings = await choose(Dialog, combined, groups);
  if (!settings) return null;
  const targets = settings.targetMode === "none" ? [combined] :
    groups.filter(g => settings.targetMode === "all" || g.level.id === settings.targetLevel);
  return { targets, settings };
}

async function clickSelection(input, levelId, outer, stage) {
  const level = input.levels.find(l => l.id === levelId);
  const { rooms } = wallRooms(levelWalls(input.walls, level), input.width * input.height);
  if (!rooms.length) return { targets: [] };
  ui.notifications.info(text("pick", { level: escape(level?.name ?? text("combined")), count: rooms.length }));
  const result = await pickRoom({ stage, rooms, outer, PIXI, window, Hooks });
  if (!result) {
    ui.notifications.info(text("cancelled"));
    return null;
  }
  return {
    targets: [{ level, rooms: result.room ? [result.room] : rooms }],
    settings: { byClick: true, createType: result.room ? "rooms" : "street", elevationRange: "full" }
  };
}

export function createRoomRegions() {
  return run(false);
}

export function createRoomRegionByClick() {
  return run(true);
}

async function run(byClick) {
  const { game, canvas, ui, foundry } = globalThis;
  const scene = canvas?.scene;
  const Dialog = foundry?.applications?.api?.DialogV2;
  const warning = !game?.user?.isGM ? "gm" : running ? "busy" :
    !canvas?.ready || !scene?.walls?.contents || !scene.dimensions || !scene.createEmbeddedDocuments ||
    (byClick ? !canvas.stage : !Dialog?.wait)
      ? "scene" : null;
  if (warning) {
    ui?.notifications?.warn(text(warning));
    return null;
  }
  running = true;
  let created = 0;
  try {
    const input = snapshot(scene);
    const signature = JSON.stringify(input);
    const { width, height } = input;
    const outer = [0, 0, width, 0, width, height, 0, height];
    const activeId = () => canvas.level?.id ?? canvas.level?._id;
    const levelId = activeId();
    const selection = byClick ? await clickSelection(input, levelId, outer, canvas.stage) : await batchSelection(input, Dialog);
    if (!selection) return null;
    if (!game.user.isGM || !canvas.ready || canvas.scene !== scene || (byClick && activeId() !== levelId) ||
        JSON.stringify(snapshot(scene)) !== signature) {
      ui.notifications.warn(text("changed"));
      return null;
    }
    const { targets, settings } = selection;
    const data = targets.flatMap(group => regions(group, settings, outer));
    if (!data.length) {
      ui.notifications.warn(text("empty"));
      return null;
    }
    if (!byClick) {
      try { localStorage.setItem(storage, JSON.stringify(settings)); } catch {}
    }
    for (let i = 0; i < data.length; i += 10) {
      const batch = await scene.createEmbeddedDocuments("Region", data.slice(i, i + 10));
      created += batch.length;
    }
    if (created !== data.length) {
      ui.notifications.error(text("failed", { count: created }));
      return null;
    }
    ui.notifications.info(byClick ? text("picked", { name: escape(data[0].name) }) : text("done", { count: created }));
    return { created };
  } catch (error) {
    console.error("createRoomRegions", error);
    ui.notifications.error(text("failed", { count: created }));
    return null;
  } finally {
    running = false;
  }
}
