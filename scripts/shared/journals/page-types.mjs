const documentName = "JournalEntryPage";

export function planPageChanges(journals, selected, type) {
  const changes = [];
  let same = 0, missing = 0;
  for (const key of selected) {
    const [journalId, pageId] = key.split(":");
    const journal = journals.get(journalId);
    const page = journal?.pages.get(pageId);
    if (!journal?.isOwner || !page) missing++;
    else if (page.type === type) same++;
    else {
      const before = page.toObject();
      changes.push({ journalId, pageId, before, after: { ...before, type, system: {} } });
    }
  }
  return { changes, same, missing };
}

function unchanged(journal, { pageId, before }) {
  const page = journal.pages.get(pageId);
  return before ? page && JSON.stringify(page.toObject()) === JSON.stringify(before) : !page;
}

async function attempt(operation) {
  try {
    await operation();
  } catch (error) {
    console.error(documentName, error);
  }
}

// Hooks can cancel individual documents without throwing. Always inspect the collection.
async function replace(journal, items) {
  const data = items.map(item => structuredClone(item.after));
  const ids = items.filter(item => item.before).map(item => item.pageId);
  if (ids.length) await attempt(() => journal.deleteEmbeddedDocuments(documentName, ids));
  const pending = data.filter(source => !journal.pages.has(source._id));
  if (pending.length) {
    await attempt(() => journal.createEmbeddedDocuments(documentName, pending, { keepId: true }));
  }
}

export async function writePages(journals, changes) {
  const done = new Map(), missing = [];
  for (const [id, group] of Map.groupBy(changes, item => item.journalId)) {
    const journal = journals.get(id);
    if (!journal?.isOwner) continue;
    try {
      if (journal.sheet?.rendered) await journal.sheet.close();
    } catch (error) {
      console.error(documentName, error);
      continue;
    }
    if (!journal.isOwner || journals.get(id) !== journal) continue;
    const items = group.filter(item => unchanged(journal, item));
    await replace(journal, items);
    for (const item of items) {
      const { pageId, before, after } = item;
      if (items.length > 1 && journal.isOwner) {
        if (!journal.pages.has(pageId)) await replace(journal, [{ ...item, before: null }]);
        else if (unchanged(journal, item)) await replace(journal, [item]);
      }
      const page = journal.pages.get(pageId);
      if (page?.type === after.type) {
        done.set(item, page.toObject());
      } else if (!page) {
        if (before) await replace(journal, [{ pageId, before: null, after: before }]);
        const recovered = journal.pages.get(pageId);
        if (!recovered) missing.push(item);
        else if (recovered.type === before.type) item.before = recovered.toObject();
      }
    }
  }
  return { done, missing };
}
