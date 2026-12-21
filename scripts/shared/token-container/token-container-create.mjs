import { msg, MATT, FLAG, VERSION, LABEL, tileCode, cleanup } from "./token-container.mjs";

const payloadKey = "token-container-payload";

async function createJournal(name, payload) {
  const folder = game.folders.find(f => f.type === "JournalEntry" && f.name === "Token Containers")
    ?? await Folder.create({ type: "JournalEntry", name: "Token Containers" });
  return JournalEntry.create({
    name: `[TC] ${name}`, folder: folder.id, ownership: { default: 0 },
    flags: { world: { [payloadKey]: payload } },
    pages: [{ name: msg("journal"), type: "text", text: {
      format: CONST.JOURNAL_ENTRY_PAGE_FORMATS?.HTML ?? 1,
      content: `<p>${foundry.utils.escapeHTML(msg("keep", { count: payload.entries.length }))}</p>`
    } }]
  });
}

export async function createContainer(scene, objects, settings) {
  if (!canvas.ready || !scene || canvas.scene !== scene) throw Error(msg("sceneError"));
  const matt = game.modules.get(MATT);
  if (!matt?.active) throw Error(msg("matt"));
  if (!objects.length || objects.some(o => scene.tokens.get(o.document.id) !== o.document)) throw Error(msg("select"));
  const levels = scene.levels?.contents ?? [];
  const level = levels.find(l => l.id === (canvas.level?.id ?? canvas.level?._id));
  if (levels.length && !Number.isFinite(level?.elevation?.bottom)) throw Error(msg("level"));
  const placement = { levels: level ? [level.id] : [], elevation: level?.elevation.bottom ?? 0, alpha: settings.alpha };
  const grid = scene.grid?.size || 100;
  const originals = objects.map(o => o.document.toObject());
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  const entries = objects.map((o, i) => {
    const data = foundry.utils.deepClone(originals[i]);
    delete data._id;
    if (data.flags?.world) delete data.flags.world["token-container-instance"];
    const width = o.w ?? (data.width || 1) * grid, height = o.h ?? (data.height || 1) * grid;
    left = Math.min(left, data.x);
    top = Math.min(top, data.y);
    right = Math.max(right, data.x + width);
    bottom = Math.max(bottom, data.y + height);
    return { data, pixel: { width, height } };
  });
  const centerX = (left + right) / 2, centerY = (top + bottom) / 2;
  for (const entry of entries) {
    entry.offset = { x: entry.data.x + entry.pixel.width / 2 - centerX,
      y: entry.data.y + entry.pixel.height / 2 - centerY };
  }
  const createdWith = { foundry: game.version, systemId: game.system.id,
    systemVersion: game.system.version, mattVersion: matt.version };
  const createdAt = Date.now();
  const payload = { schema: 3, entries, origin: { centerX, centerY, tileRotation: 0 }, createdAt, createdWith };
  const id = foundry.utils.randomID(24), actionId = foundry.utils.randomID(16);
  const size = settings.size * grid, code = tileCode();
  let tile, journal, deleting = false;
  const ids = originals.map(d => d._id);
  try {
    if (settings.storage === "journal") {
      journal = await createJournal(`${settings.name} — ${scene.name}`, payload);
      if (!journal?.uuid) throw Error(msg("run_journalMissing"));
    }
    const container = {
      toolId: FLAG, schema: 3, id, name: settings.name, runtimeVersion: VERSION,
      runtimeLabel: LABEL, runtimeActionId: actionId, ownerTileUuid: null,
      ...(journal ? { storage: { type: "journal", uuid: journal.uuid } } : { storage: { type: "tile" }, payload }),
      activeTokenIds: [], state: "stored", runtime: null, migration: null, options: settings.options,
      createdAt, createdWith, createdBy: game.user.id, sourceSceneId: scene.id, tokenCount: entries.length
    };
    [tile] = await scene.createEmbeddedDocuments("Tile", [{
      texture: { src: settings.icon }, x: centerX - size / 2, y: centerY - size / 2,
      width: size, height: size, rotation: 0, ...placement, hidden: settings.hidden, locked: settings.locked, sort: 100,
      flags: {
        world: { [FLAG]: container },
        [MATT]: { active: true, record: false, restriction: "all", controlled: "gm", trigger: ["dblclick"],
          allowpaused: true, usealpha: false, pointer: true, pertoken: false, minrequired: null,
          chance: 100, fileindex: 0, cooldown: null, actions: [{ action: "runcode", data: { code }, id: actionId }] }
      }
    }]);
    if (!tile) throw Error(msg("save"));
    await tile.update({ ...placement, [`flags.world.${FLAG}.ownerTileUuid`]: tile.uuid });
    const saved = tile.getFlag("world", FLAG);
    const stored = journal ? journal.getFlag("world", payloadKey) : saved?.payload;
    const actual = new Set(tile.levels);
    if (actual.size !== placement.levels.length || (level && !actual.has(level.id)) ||
        tile.elevation !== placement.elevation || tile.alpha !== placement.alpha ||
        saved?.ownerTileUuid !== tile.uuid || saved.id !== id || (journal && saved.storage.uuid !== journal.uuid) ||
        stored?.entries?.length !== entries.length || stored.entries.some(e => !e?.data) ||
        !tile.getFlag(MATT, "actions")?.some(a => a.id === actionId && a.data?.code === code)) {
      throw Error(msg("save"));
    }
    deleting = true;
    await scene.deleteEmbeddedDocuments("Token", ids);
    if (ids.some(id => scene.tokens.get(id))) throw Error(msg("run_remove"));
  } catch (error) {
    if (deleting) {
      const missing = originals.filter(d => !scene.tokens.get(d._id));
      if (missing.length) {
        try { await scene.createEmbeddedDocuments("Token", missing, { keepId: true }); }
        catch (restoreError) { console.error(restoreError); }
      }
      if (ids.some(id => !scene.tokens.get(id))) {
        try { await tile.update({ [`flags.${MATT}.active`]: false, [`flags.world.${FLAG}.recoveryRequired`]: true }); }
        catch (disableError) { console.error(disableError); }
        throw Error(msg("recovery"), { cause: error });
      }
    }
    try {
      await tile?.delete();
      await journal?.delete();
    } catch (rollbackError) { console.error(rollbackError); }
    throw error;
  }
  if (settings.options.cleanupCombatants) await cleanup(scene, new Set(ids), key => msg("run_" + key));
  ui.notifications.info(foundry.utils.escapeHTML(msg("created", { name: settings.name, count: entries.length })));
  return tile;
}
