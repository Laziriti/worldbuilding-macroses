import { t } from "./shared/core/i18n.mjs";
import { registerMusicSettings } from "./shared/music/music.mjs";
import { getModule, MODULE_ID } from "./shared/core/module.mjs";
import * as macros from "./macros/index.mjs";
import { registerUpdates, showPendingUpdates } from "./updates.mjs";

Hooks.once("init", () => {
  registerUpdates();
  registerMusicSettings();
  getModule().api = macros;
  if ("WorldbuildingMacros" in globalThis) {
    console.warn(`${MODULE_ID} | Имя WorldbuildingMacros занято. Используйте game.modules.get("${MODULE_ID}").api`);
  } else {
    globalThis.WorldbuildingMacros = macros;
  }
});

Hooks.once("setup", () => {
  for (const { name } of getModule().packs.values()) {
    const pack = game.packs.get(`${MODULE_ID}.${name}`);
    if (pack) pack.metadata.label = t(name);
  }
});

Hooks.once("ready", () => {
  showPendingUpdates().catch(error => console.error(`${MODULE_ID} | Ошибка показа обновлений`, error));
});
