import russian from "../../../lang/ru.json" with { type: "json" };

export function language() {
  return globalThis.game?.i18n?.lang === "en" ? "en" : "ru";
}

export function t(key, data = {}) {
  const id = "WorldbuildingMacros." + key;
  const localized = language() === "en" ? game.i18n.localize(id) : id;
  const text = localized && localized !== id ? localized : russian.WorldbuildingMacros[key] ?? id;
  return text.replace(/\{(\w+)\}/g, (_, name) => data[name]);
}
