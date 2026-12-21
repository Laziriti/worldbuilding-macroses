import { text, label, esc, fail, button, field, check, input, number, run, status, tick } from "./studio-ui.mjs";
import { libraryHTML, library, matches } from "./studio-library.mjs";
import { outputHTML, output } from "./studio-output.mjs";
import { compareAreas } from "./studio-mask.mjs";
import { drawing, surface } from "./studio-drawing.mjs";

async function load(src) {
  if (!src) fail("image");
  const image = new Image();
  image.crossOrigin = "anonymous";
  image.src = src;
  try { await image.decode(); } catch { fail("image"); }
  const w = image.naturalWidth, h = image.naturalHeight;
  if (!w || !h || Math.max(w, h) > 16384 || w * h > 64 * 1024 ** 2) fail("size");
  return image;
}

async function prepare(sourceSrc, referenceSrc, resolution) {
  const [image, reference] = await Promise.all([load(sourceSrc), load(referenceSrc)]);
  const { naturalWidth: width, naturalHeight: height } = image;
  if (!matches(width, height, reference.naturalWidth, reference.naturalHeight)) fail("ratio");
  const scale = Math.min(1, resolution / Math.max(width, height));
  const w = Math.max(1, Math.round(width * scale)), h = Math.max(1, Math.round(height * scale));
  function raster(img) {
    const ctx = surface(w, h, true);
    ctx.drawImage(img, 0, 0, w, h);
    try { return { canvas: ctx.canvas, pixels: ctx.getImageData(0, 0, w, h).data }; }
    catch { fail("image"); }
  }
  return { sourceSrc, image, w, h, a: raster(image), b: raster(reference) };
}

const ranges = { tolerance: [0, 100, 18], radius: [1, 20, 3], guard: [0, 20, 2], minArea: [1, 1000000, 100] };
function group(key, choices) {
  return `<div class="nls-row">${choices.map(k =>
    `<button type="button" data-${key}="${k}">${label(k)}</button>`).join("")}</div>`;
}

function openEditor(session, data) {
  const { panel, prefs, remember } = session;
  const { w, h, image, targetName, referenceName } = data;
  const section = (key, html) => `<details data-section="${key}" ${prefs.editor?.[key] ? "open" : ""}>
    <summary>${label(key)}</summary>${html}</details>`;
  const auto = Object.entries(ranges).map(([k, [min, max, fallback]]) =>
    field(k, Math.max(min, Math.min(max, prefs.auto?.[k] ?? fallback)), `type="number" min="${min}" max="${max}"`)).join("");
  return panel(`${text("editor")} — ${targetName}`, `
    <div class="nls-row"><b>${esc(targetName)} ← ${esc(referenceName)}</b>
      ${w}×${h} → ${image.naturalWidth}×${image.naturalHeight} ${button("fullscreen")}</div>
    <div class="nls-row">${group("view", ["overlay","composite","cutout","original"])}
        ${group("mode", ["cut","keep"])}</div>
    <div class="nls-row">${group("tool", ["round","square","rect","circle","polygon"])}
      ${field("brush", 18, 'type="number" min="1" max="300"')}
      <input type="range" min="1" max="300" name="brushRange"></div>
    <div class="nls-row">${["undo","redo","clear","finish","cancel"].map(button).join("")}
      <small class="nls-stats"></small>
      <label>${label("zoom")}<input type="range" name="zoom" min="5" max="1600"></label>
      <span class="nls-percent"></span>${button("fit")}</div>
    ${section("libraryOpen", libraryHTML(prefs.library))}
    ${section("autoOpen", `<div class="nls-row">${auto}${check("borderOnly", prefs.auto?.borderOnly ?? true)}
      ${button("calculate")}</div><p>${label("autoHelp")}</p>`)}
    ${section("exportOpen", outputHTML(prefs.output))}
    <div class="nls-viewport"></div>${button("save")}<p>${label("shortcuts")}</p>`,
  1200, (root, dialog, command) => {
    root.classList.add("nls-edit");
    for (let p = root.parentElement; p && p !== dialog.element; p = p.parentElement) p.classList.add("wb-nls-flex");
    for (const section of root.querySelectorAll("details")) {
      section.ontoggle = () => remember(`editor.${section.dataset.section}`, section.open);
    }
    const context = { ...session, ...data, root, dialog, command };
    const tools = drawing(context);
    const task = fn => run(root, fn).then(tools.redraw);
    const action = (key, fn) => command(key, () => task(fn));
    const editor = { ...context, ...tools, action, task };
    library(editor);
    output(editor);
    for (const key of Object.keys(ranges)) {
      const el = input(root, key);
      el.onchange = () => { if (el.value && el.validity.valid) remember("auto." + key, Number(el.value)); };
    }
    input(root, "borderOnly").onchange = e => remember("auto.borderOnly", e.target.checked);
    async function calculate() {
      tools.ready();
      const options = { borderOnly: input(root, "borderOnly").checked };
      for (const [k, [min, max]] of Object.entries(ranges)) {
        options[k] = Math.round(number(input(root, k).value, k, min, max));
      }
      status(root, text("comparing"));
      await tick();
      const result = await compareAreas(data.a.pixels, data.b.pixels, w, h, options, tools.alive);
      if (!result || !tools.alive()) return;
      tools.edit(mask => mask.set(result), false);
      status(root, text("compared"));
    }
    action("calculate", calculate);
    if (data.startAutomatic) void task(calculate);
    else status(root, text("blank"));
  }, 980);
}

export { prepare, openEditor };
