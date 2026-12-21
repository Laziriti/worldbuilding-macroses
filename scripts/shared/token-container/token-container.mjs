import ru from "../../../lang/ru.json" with { type: "json" };
import en from "../../../lang/en.json" with { type: "json" };
import { t } from "../core/i18n.mjs";

export const msg = (key, data) => t("tc_" + key, data);
export const MATT = "monks-active-tiles";
export const FLAG = "token-container";
export const VERSION = 30402;
export const LABEL = "3.4.2";
const legacy = "TOKEN_CONTAINER_MATT_SAFE_SCOPE_V33";
const signature = "TOKEN_CONTAINER_RUNTIME";

function standalone(tile, translations, run, cleanup) {
  const messages = game.i18n?.lang === "en" ? translations.en : translations.ru;
  const text = (key, data) => messages[key].replace(/\{(\w+)\}/g, (_, name) => data[name]);
  return run(tile, "toggle", text, cleanup).catch(error => {
    console.error("Token Container", error);
    ui.notifications.error(foundry.utils.escapeHTML(String(error.message ?? error)));
  });
}

export function tileCode() {
  const messages = lang => Object.fromEntries(Object.entries(lang.WorldbuildingMacros)
    .filter(([key]) => key.startsWith("tc_run_")).map(([key, value]) => [key.slice(7), value]));
  const translations = JSON.stringify({ ru: messages(ru), en: messages(en) });
  return `/* ${signature} ${LABEL} */
return await (${standalone})(typeof tile === "undefined" ? null : tile, ${translations}, ${runContainer}, ${cleanup});`;
}

// Serialized into MATT. Keep this function independent of module scope.
async function runContainer(input, operation, msg, cleanup, migrate) {
  const tile = input?.document ?? input;
  if (!game.user.isGM) throw Error(msg("gm"));
  if (tile?.documentName !== "Tile" || !tile.parent) throw Error(msg("invalid"));
  const scene = tile.parent;
  const locks = globalThis.__TOKEN_CONTAINER_LOCKS__ ??= new Set();
  if (locks.has(tile.uuid)) throw Error(msg("busy"));
  locks.add(tile.uuid);
  const flag = "token-container", instance = "token-container-instance", payloadFlag = "token-container-payload";
  const clone = foundry.utils.deepClone;
  const env = () => ({ foundry: game.version, systemId: game.system.id, systemVersion: game.system.version });
  let state;
  const marker = doc => doc.getFlag("world", instance);
  const active = () => {
    const ids = new Set(state.activeTokenIds);
    return scene.tokens.contents.filter(doc => {
      const tag = marker(doc);
      if (!tag) return ids.has(doc.id);
      if (typeof tag === "string") return tag === state.id;
      return tag.containerId === state.id && (!tag.tileUuid || tag.tileUuid === tile.uuid);
    });
  };
  async function write(patch) {
    const fields = Object.fromEntries(Object.entries(patch).map(([k,v]) => [`flags.world.${flag}.${k}`, v]));
    await tile.update(fields);
    state = tile.getFlag("world", flag);
    if (patch.id && (state.id !== patch.id || state.ownerTileUuid !== tile.uuid ||
        state.storage.uuid !== patch.storage.uuid)) throw Error(msg("invalid"));
    if ("migration" in patch && (state.migration?.id !== patch.migration?.id ||
        state.migration?.phase !== patch.migration?.phase)) throw Error(msg("invalid"));
  }
  try {
    state = tile.getFlag("world", flag);
    if (!state?.id || state.schema !== 3 || state.recoveryRequired) throw Error(msg("invalid"));
    const copy = state.ownerTileUuid !== tile.uuid;
    if (state.migration && (copy || !migrate)) throw Error(msg("migration"));
    if (operation === "finish" && !state.migration) return { status: "skipped" };
    let journal, payload;
    if (state.storage?.type === "journal") {
      journal = await fromUuid(state.storage.uuid);
      if (journal?.documentName !== "JournalEntry") throw Error(msg("journalMissing"));
      payload = journal.getFlag("world", payloadFlag);
    } else if (state.storage?.type === "tile") payload = state.payload;
    if (payload?.schema !== 3 || !Array.isArray(payload.entries) || !payload.entries.length ||
        payload.entries.some(entry => !entry?.data)) throw Error(msg("invalid"));

    if (copy) {
      let storage = state.storage;
      if (journal) {
        journal = await JournalEntry.create({
          name: `${journal.name} — ${msg("copy")}`, folder: journal.folder?.id ?? null,
          ownership: { default: 0 }, flags: { world: { [payloadFlag]: clone(payload) } }
        });
        storage = { type: "journal", uuid: journal.uuid };
      }
      try {
        await write({ id: foundry.utils.randomID(24), copiedFrom: state.id, ownerTileUuid: tile.uuid,
          storage, activeTokenIds: [], state: "stored", runtime: null });
      } catch (error) {
        if (journal && tile.getFlag("world", flag)?.storage?.uuid !== journal.uuid) await journal.delete();
        throw error;
      }
    }
    const entries = payload.entries;
    const slot = doc => Number(marker(doc)?.slot ?? state.activeTokenIds?.indexOf(doc.id) ?? -1);
    function index(docs) {
      const map = new Map();
      for (const doc of docs) {
        const i = slot(doc);
        if (!Number.isInteger(i) || i < 0 || !entries[i] || map.has(i)) throw Error(msg("slot"));
        map.set(i, doc);
      }
      return map;
    }
    async function sync(extra = {}) {
      const ids = active().sort((a,b) => slot(a) - slot(b)).map(doc => doc.id);
      await write({ activeTokenIds: ids, state: ids.length ? "deployed" : "stored", runtime: null, ...extra });
    }
    function clean(data) {
      delete data._id;
      if (data.flags?.world) delete data.flags.world[instance];
      return data;
    }
    const grid = scene.grid?.size || 100;
    const cx = tile.x + tile.width / 2, cy = tile.y + tile.height / 2;
    const delta = (tile.rotation || 0) - (payload.origin?.tileRotation || 0);
    const cos = Math.cos(delta * Math.PI / 180), sin = Math.sin(delta * Math.PI / 180);
    const relative = state.options?.placement === "relative";
    async function capture(indexed, migrating = false) {
      const next = { ...payload, entries: entries.slice(), lastCapturedAt: Date.now(), capturedWith: env() };
      for (const [i, doc] of indexed) {
        const data = clean(doc.toObject());
        const pixel = { width: doc.object?.w ?? (doc.width || 1) * grid,
          height: doc.object?.h ?? (doc.height || 1) * grid };
        let offset = entries[i].offset;
        if (relative) {
          const x = doc.x + pixel.width / 2 - cx, y = doc.y + pixel.height / 2 - cy;
          offset = { x: x * cos + y * sin, y: y * cos - x * sin };
          data.rotation = (data.rotation || 0) - delta;
        }
        next.entries[i] = { data, pixel, offset };
      }
      if (migrating) Object.assign(next, { lastMigratedAt: Date.now(), migratedWith: env() });
      if (journal) await journal.setFlag("world", payloadFlag, next);
      else await write({ payload: next });
      const saved = journal ? journal.getFlag("world", payloadFlag) : state.payload;
      if (saved?.lastCapturedAt !== next.lastCapturedAt) throw Error(msg("invalid"));
    }
    async function remove(docs) {
      if (!docs.length) return;
      const ids = new Set(docs.map(doc => doc.id));
      await scene.deleteEmbeddedDocuments("Token", [...ids]);
      if (docs.some(doc => scene.tokens.get(doc.id))) throw Error(msg("remove"));
      if (state.options?.cleanupCombatants) await cleanup(scene, ids, msg);
    }
    async function spawn(indexed, migrationId) {
      const sources = [], missing = [];
      entries.forEach((entry, i) => {
        if (indexed.has(i)) return;
        const data = clean(clone(entry.data));
        if (data.actorId && !game.actors.get(data.actorId)) {
          missing.push(data.name || data.actorId);
          return;
        }
        data.flags ??= {};
        data.flags.world ??= {};
        data.flags.world[instance] = { containerId: state.id, tileUuid: tile.uuid, slot: i,
          ...(migrationId ? { migrationId } : {}) };
        if (relative) {
          const { x, y } = entry.offset ?? { x: 0, y: 0 };
          data.x = cx + x * cos - y * sin - (entry.pixel?.width ?? (data.width || 1) * grid) / 2;
          data.y = cy + x * sin + y * cos - (entry.pixel?.height ?? (data.height || 1) * grid) / 2;
          data.rotation = (data.rotation || 0) + delta;
        }
        sources.push(data);
      });
      let created = [];
      try {
        if (sources.length) {
          created = await scene.createEmbeddedDocuments("Token", sources);
          const corrections = [];
          for (const doc of created) {
            const elevation = entries[slot(doc)]?.data.elevation;
            if (Number.isFinite(elevation) && doc.elevation !== elevation) corrections.push({ _id: doc.id, elevation });
          }
          if (corrections.length) await scene.updateEmbeddedDocuments("Token", corrections);
        }
      } finally {
        await sync({ lastDeployedAt: Date.now() });
      }
      const count = entries.length - index(active()).size;
      if (count) throw Error(msg("missing", { count, actors: missing.join(", ") || "—" }));
      return created;
    }

    const docs = active(), indexed = index(docs);
    if (migrate) return await migrate({ state, docs, indexed, payload, env, write, spawn, capture, remove, sync, marker });
    if (operation === "toggle") operation = docs.length ? "pack" : "deploy";
    if (operation === "pack") {
      if (!docs.length) {
        await sync();
        return { status: "skipped" };
      }
      if (state.options?.captureOnPack) await capture(indexed);
      await remove(docs);
      await sync({ lastPackedAt: Date.now() });
      return { status: "ok", deleted: docs.length };
    }
    if (operation !== "deploy") throw Error(msg("invalid"));
    const created = await spawn(indexed);
    if (created.length && state.options?.selectTokens && globalThis.canvas?.scene?.id === scene.id) {
      canvas.tokens.activate();
      canvas.tokens.releaseAll();
      for (const doc of created) doc.object?.control({ releaseOthers: false });
    }
    return { status: "ok", created: created.length };
  } finally {
    locks.delete(tile.uuid);
  }
}

export async function cleanup(scene, ids, msg) {
  try {
    for (const combat of game.combats) {
      if ((combat.scene?.id ?? combat.sceneId) !== scene.id) continue;
      const matches = combat.combatants.filter(c => ids.has(c.tokenId)).map(c => c.id);
      if (matches.length) await combat.deleteEmbeddedDocuments("Combatant", matches);
    }
  } catch (error) {
    console.warn(error);
    ui.notifications.warn(msg("combat"));
  }
}

const actionsOf = tile => tile.getFlag(MATT, "actions") ?? [];
const signed = action => action?.action === "runcode" && typeof action.data?.code === "string" &&
  [legacy, signature].some(s => action.data.code.includes(s));

export function recognized(tile) {
  const data = tile.getFlag("world", FLAG);
  return Boolean(data?.id && (data.toolId === FLAG ||
    (!data.toolId && data.schema === 3 && actionsOf(tile).some(signed))));
}

export async function upgrade(tile, code) {
  const data = tile.getFlag("world", FLAG);
  if (!recognized(tile) || data.schema !== 3 || data.recoveryRequired) throw Error(msg("run_invalid"));
  if (globalThis.__TOKEN_CONTAINER_LOCKS__?.has(tile.uuid)) throw Error(msg("run_busy"));
  const actions = actionsOf(tile);
  const version = data.runtimeVersion === undefined && actions.some(a => signed(a) && a.data.code.includes(legacy))
    ? 30300 : Number(data.runtimeVersion);
  if (!Number.isInteger(version) || version <= 0 || version > VERSION) throw Error(msg("version"));
  if (version === VERSION) return false;
  const matches = actions.filter(a => signed(a) ||
    (data.runtimeActionId && a.id === data.runtimeActionId && a.action === "runcode"));
  if (matches.length !== 1) throw Error(msg("ambiguous"));
  const target = matches[0], id = target.id || foundry.utils.randomID(16);
  await tile.update({
    [`flags.${MATT}.actions`]: actions.map(a => a === target ? { ...a, id, data: { ...a.data, code } } : a),
    [`flags.world.${FLAG}.toolId`]: FLAG,
    [`flags.world.${FLAG}.runtimeVersion`]: VERSION,
    [`flags.world.${FLAG}.runtimeLabel`]: LABEL,
    [`flags.world.${FLAG}.runtimeActionId`]: id,
    [`flags.world.${FLAG}.updatedAt`]: Date.now()
  });
  if (tile.getFlag("world", FLAG).runtimeVersion !== VERSION ||
      !actionsOf(tile).some(a => a.id === id && a.data?.code === code)) throw Error(msg("ambiguous"));
  return true;
}

async function prepare({ state, docs, payload, indexed, env, write, spawn }) {
  if (state.migration?.phase === "captured") throw Error(msg("run_migration"));
  const migration = state.migration ?? {
    id: foundry.utils.randomID(24), phase: "preparing", preparedAt: Date.now(), preparedWith: env(),
    originalTokenIds: docs.map(d => d.id), payloadBackup: foundry.utils.deepClone(payload)
  };
  if (!state.migration) await write({ migration });
  const created = await spawn(indexed, migration.id);
  await write({ migration: { ...migration, phase: "prepared", materializedAt: Date.now() } });
  return { status: "ok", created: created.length };
}

async function finish({ state, docs, payload, indexed, env, write, capture, remove, sync, marker }) {
  const m = state.migration;
  const originals = new Set(m.originalTokenIds);
  if (m.phase !== "captured") {
    if (indexed.size !== payload.entries.length || docs.filter(d => originals.has(d.id)).length !== originals.size) {
      throw Error(msg("incomplete"));
    }
    await capture(indexed, true);
    await write({ migration: { ...m, phase: "captured", capturedAt: Date.now(), capturedWith: env() } });
  }
  const temporary = docs.filter(d => !originals.has(d.id) && marker(d)?.migrationId === m.id);
  await remove(temporary);
  await sync({ migration: null, lastMigration: { id: m.id, preparedAt: m.preparedAt,
    completedAt: Date.now(), from: m.preparedWith, to: env() } });
  return { status: "ok", deleted: temporary.length };
}

export function operate(tile, operation) {
  const migration = operation === "prepare" ? prepare : operation === "finish" ? finish : null;
  return runContainer(tile, operation, (key, data) => msg("run_" + key, data), cleanup, migration);
}
