import { FLAG, session, text, label, button, select, option, check, levels, backup, fail, run, input, status, number } from "../../shared/levels/studio-ui.mjs";
import { openBuilder, signature } from "../../shared/levels/studio-builder.mjs";
import { prepare, openEditor } from "../../shared/levels/studio-editor.mjs";

function openPair(context) {
  const { panel, prefs, remember } = context;
  const scene = globalThis.canvas?.scene;
  const list = levels(scene).filter(l => l.background?.src);
  if (list.length < 2) fail("needPair");
  const previous = prefs.pairByScene?.[scene.id] ?? {};
  const active = canvas.level?.id ?? canvas.level?._id;
  const target = list.find(l => l.id === previous.targetID) ?? list.find(l => l.id === active) ?? list.at(-1);
  const reference = list.find(l => l !== target && l.id === previous.referenceID) ??
    list[list.indexOf(target) - 1] ?? list[1];
  const options = selected => list.map(l =>
    option(l.id, `${l.name} [${l.elevation?.bottom} … ${l.elevation?.top}]`, selected.id)).join("");
  const checks = ["targetOriginal", "referenceOriginal", "startAutomatic"];
  return panel(`${text("editor")} — ${scene.name}`, `
    ${select("target", options(target))}${select("reference", options(reference))}
    ${checks.map(k => check(k, prefs.pair?.[k] ?? true)).join("")}
    ${select("resolution", [768,1024,1536,2048].map(n => option(n, n, prefs.pair?.resolution ?? 1536)).join(""))}
    ${check("fullscreen", prefs.editor?.fullscreen ?? true)}
    <p>${label("pairHelp")}</p>${button("open")}`, 700, (root, dialog, command) => {
    const get = k => input(root, k);
    function choices() {
      for (const k of checks) remember("pair." + k, get(k).checked);
      remember("pair.resolution", number(get("resolution").value, "resolution", 256, 2048));
      remember("editor.fullscreen", get("fullscreen").checked);
      for (const key of ["target","reference"]) remember(`pairByScene.${scene.id}.${key}ID`, get(key).value);
    }
    root.onchange = choices;
    command("open", () => run(root, async () => {
      choices();
      const live = game.scenes.get(scene.id)?.levels;
      const a = live?.get(get("target").value), b = live?.get(get("reference").value);
      if (!a || !b) fail("missingLevel");
      if (a === b) fail("different");
      const transform = signature(a);
      if (transform !== signature(b)) fail("transform");
      const expectedSrc = a.background.src;
      const source = (prefs.pair.targetOriginal && backup(a).originalSrc) || expectedSrc;
      const ref = (prefs.pair.referenceOriginal && backup(b).originalSrc) || b.background.src;
      status(root, text("preparing"));
      const images = await prepare(source, ref, prefs.pair.resolution);
      if (!root.isConnected) return;
      await openEditor(context, { ...images, transform, expectedSrc, sceneID: scene.id, levelID: a.id,
        targetName: a.name, referenceName: b.name, startAutomatic: prefs.pair.startAutomatic });
      await dialog.close();
    }));
  });
}

function openRestore({ panel }) {
  const scene = globalThis.canvas?.scene;
  const list = levels(scene).filter(l => backup(l).previousSrc || backup(l).originalSrc);
  if (!list.length) fail("noBackup");
  return panel(text("restore"), `
    ${select("level", list.map(l => option(l.id, l.name)).join(""))}
    ${select("which", ["previousSrc","originalSrc"].map(k => option(k, text(k))).join(""))}
    <p>${label("restoreHelp")}</p>${button("restore")}`, 630, (root, dialog, command) => {
    command("restore", () => run(root, async () => {
      const level = game.scenes.get(scene.id)?.levels?.get(input(root, "level").value);
      if (!level) fail("missingLevel");
      const old = backup(level), previousSrc = level.background.src;
      const src = old[input(root, "which").value];
      if (!src || src === previousSrc) fail("noChange");
      await level.update({ "background.src": src,
        [`flags.world.${FLAG}`]: { ...old, previousSrc, updatedAt: new Date().toISOString() } });
      ui.notifications.info(label("updated"));
      await dialog.close();
    }));
  });
}

async function nativeLevelStudio() {
  const game = globalThis.game;
  const issue = !game?.user?.isGM ? "gm" : Number(game.release?.generation) < 14 ? "version" :
    !game.scenes || !globalThis.foundry?.applications?.api?.DialogV2 ? "unavailable" : null;
  if (issue) {
    globalThis.ui?.notifications?.warn(text(issue));
    return null;
  }
  const context = session();
  const modes = { build: openBuilder, editor: openPair, restore: openRestore };
  return context.panel(text("title"), `<div class="nls-menu">${Object.keys(modes).map(button).join("")}</div>
    <p>${label("help", { book: text("book") })}</p>`, 610, (root, dialog, command) => {
    for (const [key, open] of Object.entries(modes)) command(key, () => run(root, async () => {
      await open(context);
      await dialog.close();
    }));
  });
}

export { nativeLevelStudio };
