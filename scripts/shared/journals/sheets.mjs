// Повторяет порядок выбора ClientDocument._getSheetClass в v14.
export function sheetInfo(doc) {
  const sheets = CONFIG[doc.documentName].sheetClasses[doc.type ?? "base"] ?? {};
  const entries = Object.entries(sheets);
  const fallback = entries.find(([, s]) => s.default) ??
    entries.find(([, s]) => s.canBeDefault) ?? entries.at(-1);
  const raw = doc.getFlag("core", "sheetClass") ?? "";
  const id = raw && Object.hasOwn(sheets, raw) ? raw : fallback?.[0];
  return { sheets, raw, id, defaultId: fallback?.[0] };
}

export function planSheetChanges(collection, ids, target) {
  const changes = [];
  for (const id of ids) {
    const doc = collection.get(id);
    if (!doc?.isOwner) continue;
    const info = sheetInfo(doc);
    if (target && (!Object.hasOwn(info.sheets, target) || info.sheets[target].canConfigure === false)) continue;
    if (target ? info.id === target && (!info.raw || info.raw === target) : !info.raw) continue;
    changes.push({ id, before: info.raw, after: target });
  }
  return changes;
}

function eligible(collection, { id, before }) {
  const doc = collection.get(id);
  return doc?.isOwner && sheetInfo(doc).raw === before;
}

export async function writeSheets(collection, changes) {
  const ready = [];
  for (const change of changes) {
    if (!eligible(collection, change)) continue;
    try {
      const sheet = collection.get(change.id).sheet;
      if (sheet?.rendered) {
        await sheet.close();
        if (sheet.rendered) continue;
      }
      ready.push(change);
    } catch (error) {
      console.error("Не удалось закрыть бланк", change.id, error);
    }
  }

  // Как в DocumentSheetConfig v14, пустая строка снимает переопределение
  // и вызывает сброс кеша бланка через _onSheetChange.
  const pending = ready.filter(change => eligible(collection, change));
  if (!pending.length) return [];
  const updates = pending.map(({ id, after }) => ({ _id: id, "flags.core.sheetClass": after }));
  try {
    await collection.documentClass.updateDocuments(updates);
  } catch (error) {
    console.warn("Пакетная смена бланков не удалась, повторяем по одному", error);
    for (const change of pending) {
      if (!eligible(collection, change)) continue;
      try {
        await collection.get(change.id).setFlag("core", "sheetClass", change.after);
      } catch (cause) {
        console.error("Не удалось изменить бланк", change.id, cause);
      }
    }
  }
  return pending.filter(({ id, after }) => {
    const doc = collection.get(id);
    return doc && sheetInfo(doc).raw === after;
  });
}
