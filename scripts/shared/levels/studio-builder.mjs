import { FLAG, text, label, esc, fail, levels, number, field, select, option, check, button, input, status, run, confirm, tick } from "./studio-ui.mjs";

const textureDefaults = { anchorX: 0.5, anchorY: 0.5, offsetX: 0, offsetY: 0, fit: "fill", scaleX: 1, scaleY: 1, rotation: 0 };
const collections = { walls: "Wall", regions: "Region", tokens: "Token", tiles: "Tile", lights: "AmbientLight",
  sounds: "AmbientSound", drawings: "Drawing", notes: "Note" };

function signature(level) {
  const textures = level.toObject().textures ?? {};
  return JSON.stringify(Object.entries(textureDefaults).map(([k, v]) => textures[k] ?? v));
}

function sourceFor(scene, id) {
  if (id || scene.levels?.size) {
    const level = scene.levels?.get(id);
    if (!level) fail("missingLevel");
    return level.toObject();
  }
  const { background: bg = {}, foreground, textures = {}, backgroundColor } = scene.toObject();
  for (const key of Object.keys(textureDefaults)) {
    if (bg?.[key] !== undefined) textures[key] ??= bg[key];
  }
  return { background: { src: bg?.src, color: bg?.color ?? backgroundColor ?? "#000000",
    tint: bg?.tint ?? "#ffffff", alphaThreshold: bg?.alphaThreshold ?? 0.75 },
    foreground: typeof foreground === "string" ? { src: foreground } : foreground ?? { src: null }, textures };
}

function geometry(scene) {
  const { width, height, padding, grid = {} } = scene;
  const { type, size, distance, units, shiftX = 0, shiftY = 0 } = grid;
  return { width, height, padding, type, size, distance, units, shiftX, shiftY };
}

function shift(data, delta) {
  if (typeof data.elevation === "number") data.elevation += delta;
  else for (const key of ["bottom", "top"]) {
    if (typeof data.elevation?.[key] === "number") data.elevation[key] += delta;
  }
}

function planScene(rows, options, { randomID, embedded }) {
  if (rows.length < 2) fail("needRows");
  if (!options.name.trim()) fail("needName");
  const base = rows[0].scene.toObject();
  const geometry0 = geometry(base);
  const sorted = rows.map(row => {
    const bottom = number(row.bottom, "bottom");
    const top = number(bottom + number(row.height, "height", 0.001), "height");
    if (!row.name.trim() || top <= bottom) fail("invalidRow");
    const data = sourceFor(row.scene, row.sourceLevel);
    if (!data.background?.src) fail("noBackground", { name: row.name });
    const g = geometry(row.scene.toObject());
    const keys = Object.keys(g).filter(k => g[k] !== geometry0[k]);
    if (keys.length) fail("geometry", { name: row.scene.name, keys: keys.join(", ") });
    return { ...row, bottom, top, data, id: randomID(), refs: new Map(), copies: [] };
  }).sort((a, b) => a.bottom - b.bottom);
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i].bottom < sorted[i - 1].top) fail("overlap", { a: sorted[i - 1].name, b: sorted[i].name });
  }

  delete base._stats;
  delete base.initial;
  for (const key of Object.values(embedded ?? {})) if (typeof key === "string") delete base[key];
  for (const key of Object.keys(collections)) base[key] = [];
  Object.assign(base, { _id: randomID(), name: options.name.trim(), active: false, navigation: false, thumb: null, levels: [] });
  if (base.background) base.background.src = null;
  if (typeof base.foreground === "string") base.foreground = null;
  else if (base.foreground) base.foreground.src = null;
  base.flags ??= {};
  delete base.flags.levels;
  base.flags.world ??= {};
  base.flags.world[FLAG] = { assembledAt: new Date().toISOString(),
    sources: sorted.map(r => ({ scene: r.scene.uuid, level: r.sourceLevel || null, newLevel: r.id })) };

  // Prefer a copy in this row. Across rows, only a unique destination is safe.
  const refs = new Map(), warnings = new Set(), sources = new Set(rows.map(r => r.scene.id));
  function register(row, uuid, type, id) {
    const next = `Scene.${base._id}.${type}.${id}`;
    row.refs.set(uuid, next);
    refs.set(uuid, refs.has(uuid) ? null : next);
  }
  for (const row of sorted) {
    if (row.sourceLevel) register(row, `${row.scene.uuid}.Level.${row.sourceLevel}`, "Level", row.id);
    for (const [key, type] of Object.entries(collections)) {
      if (!(["walls", "regions", "tokens"].includes(key) ? options[key] : options.extras)) continue;
      for (const doc of row.scene[key]?.contents ?? []) {
        const d = doc.toObject();
        const ids = [...(d.levels ?? doc.levels ?? [])];
        if (ids.length ? !ids.includes(row.sourceLevel) : d.level && d.level !== row.sourceLevel) continue;
        d._id = randomID();
        delete d._stats;
        if (type === "Token") {
          d.level = row.id;
          if (d.delta) delete d.delta._id;
        } else if (type === "Region" || type === "Wall" || "levels" in d) d.levels = [row.id];
        else if ("level" in d) d.level = row.id;
        else fail("unsupported", { type, name: doc.name || doc.id });
        shift(d, row.bottom - (row.data.elevation?.bottom ?? 0));
        if (type === "Region") {
          d.elevation ??= {};
          d.elevation.bottom ??= row.bottom;
          d.elevation.top ??= row.top;
          if ("tokens" in d) d.tokens = [];
        }
        row.copies.push({ key, d });
        register(row, doc.uuid, type, d._id);
      }
    }
  }
  function rewrite(row, value) {
    if (typeof value === "string") {
      return value.replace(/Scene\.([A-Za-z0-9]+)\.(?:Level|Region|Token|Wall|Tile|AmbientLight|AmbientSound|Drawing|Note)\.[A-Za-z0-9]+/g,
        (uuid, id) => {
          const next = row.refs.get(uuid) ?? refs.get(uuid);
          if (!next && sources.has(id)) warnings.add(uuid);
          return next ?? uuid;
        });
    }
    if (value && typeof value === "object") {
      for (const key of Object.keys(value)) value[key] = rewrite(row, value[key]);
    }
    return value;
  }
  sorted.forEach((row, i) => {
    const d = row.data;
    delete d._stats;
    Object.assign(d, { _id: row.id, name: row.name.trim(), sort: i * 100000, elevation: { bottom: row.bottom, top: row.top } });
    d.visibility ??= {};
    d.visibility.levels = options.hideAbove ? sorted.slice(i + 1).map(r => r.id) : [];
    base.levels.push(rewrite(row, d));
    for (const { key, d: copy } of row.copies) {
      const token = copy.attachment?.token;
      if (key === "regions" && token && !token.includes(".")) {
        const uuid = `${row.scene.uuid}.Token.${token}`;
        const mapped = row.refs.get(uuid) ?? refs.get(uuid);
        if (!mapped) fail("attachment", { name: copy.name });
        copy.attachment.token = mapped.split(".").at(-1);
      }
      base[key].push(rewrite(row, copy));
    }
  });
  return { base, warnings };
}

async function createScene(Scene, base) {
  const expected = base.levels.map(l => l._id);
  const copies = Object.keys(collections).flatMap(key => base[key].map(d =>
    ({ key, id: d._id, level: d.level, levels: d.levels })));
  const id = base._id;
  const created = await Scene.create(base, { keepId: true, keepEmbeddedIds: true, renderSheet: false });
  if (!created) fail("creation");
  try {
    if (created.id !== id || created.levels?.size !== expected.length ||
        expected.some(key => !created.levels.get(key))) fail("creation");
    for (const copy of copies) {
      const doc = created[copy.key]?.get(copy.id)?.toObject();
      if (!doc || (copy.levels ? ![...(doc.levels ?? [])].includes(copy.levels[0]) : doc.level !== copy.level)) fail("creation");
    }
    return created;
  } catch (error) {
    try { await created.delete(); }
    catch (rollback) {
      console.error(rollback);
      ui.notifications.warn(label("rollback"));
    }
    throw error;
  }
}

function openBuilder({ prefs, panel, remember }) {
  const scenes = [...game.scenes.contents].sort((a, b) => a.name.localeCompare(b.name));
  const settings = { name: text("defaultName"), walls: true, regions: true, tokens: false,
    extras: false, hideAbove: true, ...prefs.builder };
  const keys = ["walls", "regions", "tokens", "extras", "hideAbove"];
  return panel(text("build"), `
    <p>${label("buildHelp")}</p>${field("name", settings.name)}
    <div class="nls-drop">${label("drop")}</div>
    <div class="nls-row">${select("scene", scenes.map(s => option(s.id, s.name)).join(""))}${button("add")}</div>
    <div class="nls-table"><table><thead><tr>${["source","levelName","bottom","height"].map(k =>
      `<th>${label(k)}</th>`).join("")}<th></th></tr></thead><tbody></tbody></table></div>
    <div class="nls-row">${keys.map(k => check(k, settings[k])).join("")}</div>
    <p>${label("copyHelp")}</p>${button("create")}`, 1020, (root, dialog, command) => {
    const body = root.querySelector("tbody");
    input(root, "name").oninput = e => remember("builder.name", e.target.value);
    for (const key of keys) input(root, key).onchange = e => remember("builder." + key, e.target.checked);
    function add(scene) {
      if (!scene || scene.pack || scene.documentName !== "Scene" || !game.scenes.get(scene.id)) fail("worldOnly");
      const list = levels(scene);
      const active = globalThis.canvas?.level;
      const level = list.find(l => scene.id === globalThis.canvas?.scene?.id && l.id === (active?.id ?? active?._id)) ?? list[0];
      const last = body.lastElementChild;
      const bottom = last ? Number(input(last, "bottom").value) + Number(input(last, "height").value) : 0;
      const height = level?.elevation?.top - level?.elevation?.bottom;
      const tr = document.createElement("tr");
      tr.dataset.scene = scene.id;
      tr.innerHTML = `<td>${esc(scene.name)}<select name="sourceLevel">${list.map(l =>
        option(l.id, l.name, level.id)).join("") || option("", text("sceneBg"))}</select></td>
        <td><input name="levelName" value="${esc(scene.name)}"></td>
        <td><input type="number" step="any" name="bottom" value="${bottom}"></td>
        <td><input type="number" step="any" name="height" value="${Number.isFinite(height) && height > 0 ? height : 10}"></td>
        <td>${button("remove")}</td>`;
      tr.querySelector("button").onclick = () => tr.remove();
      body.append(tr);
    }
    command("add", () => run(root, () => add(game.scenes.get(input(root, "scene").value))));
    const drop = root.querySelector(".nls-drop");
    drop.ondragover = e => { e.preventDefault(); drop.classList.add("over"); };
    drop.ondragleave = () => drop.classList.remove("over");
    drop.ondrop = e => {
      e.preventDefault();
      e.stopPropagation();
      drop.ondragleave();
      void run(root, async () => {
        let data;
        try { data = JSON.parse(e.dataTransfer.getData("text/plain")); } catch { fail("worldOnly"); }
        if (data?.type !== "Scene") fail("worldOnly");
        add(data.uuid ? await fromUuid(data.uuid) : game.scenes.get(data.id));
      });
    };
    command("create", () => run(root, async () => {
      status(root, text("preparing"));
      await tick();
      const rows = [...body.rows].map(tr => {
        const scene = game.scenes.get(tr.dataset.scene);
        if (!scene) fail("worldOnly");
        const value = k => input(tr, k).value;
        return { scene, sourceLevel: value("sourceLevel"), name: value("levelName"), bottom: value("bottom"), height: value("height") };
      });
      const Scene = getDocumentClass("Scene");
      const options = { name: input(root, "name").value };
      for (const k of keys) options[k] = input(root, k).checked;
      const { base, warnings } = planScene(rows, options, { randomID: foundry.utils.randomID, embedded: Scene.metadata.embedded });
      if (warnings.size) {
        console.warn("Native Level Studio", [...warnings]);
        if (!await confirm("links", { n: warnings.size })) return status(root, "");
      }
      if (!root.isConnected) return;
      const created = await createScene(Scene, base);
      ui.notifications.info(label("created", { name: created.name }));
      await dialog.close();
    }));
  });
}

export { openBuilder, planScene, createScene, signature };
