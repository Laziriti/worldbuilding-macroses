const bySort = (a, b) => a.sort - b.sort;

// Foundry displays sorted categories first, then uncategorized pages.
export function pageGroups(journal) {
  const groups = new Map(journal.categories.contents.slice().sort(bySort)
    .map(category => [category.id, { category, pages: [] }]));
  const last = { pages: [] };
  for (const page of journal.pages.contents.slice().sort(bySort)) {
    (groups.get(page.category) ?? last).pages.push(page);
  }
  return [...groups.values(), last].filter(group => group.pages.length);
}

export function canMerge(journal) {
  return journal?.isOwner && !journal.pack && journal.pages.size > 0
    && journal.pages.contents.every(page => page.isOwner);
}

function rewrite(text, journalId, links) {
  const pattern = /(@(?:UUID|Embed)\[|data-uuid\s*=\s*["'])(JournalEntry\.[\w-]+(?:\.JournalEntryPage\.[\w-]+)?|\.(?:JournalEntryPage\.)?[\w-]+)(?=[#\s\]"'])|@JournalEntry\[([\w-]+)\]/gi;
  return text.replace(pattern, (original, prefix, uuid, legacy) => {
    if (legacy) {
      const first = links.get("JournalEntry." + legacy);
      return first ? "@UUID[" + first + "]" : original;
    }
    const key = uuid.startsWith(".") ? "JournalEntry." + journalId + ".JournalEntryPage." + uuid.split(".").at(-1) : uuid;
    return links.has(key) ? prefix + links.get(key) : original;
  });
}

export function mergedData({ journals, name, folder, grouped, randomID }) {
  const data = { _id: randomID(), name, folder, pages: [], categories: [] };
  const links = new Map(), pending = [];
  for (const journal of journals) {
    const source = "JournalEntry." + journal.id;
    for (const { category, pages } of pageGroups(journal)) {
      let categoryId = null;
      if (grouped) {
        categoryId = randomID();
        data.categories.push({
          _id: categoryId, name: [journal.name, category?.name].filter(Boolean).join(" / "),
          sort: (data.categories.length + 1) * 100000
        });
      }
      for (const page of pages) {
        const id = randomID();
        const target = "JournalEntry." + data._id + ".JournalEntryPage." + id;
        if (!links.has(source)) links.set(source, target);
        links.set(source + ".JournalEntryPage." + page.id, target);
        pending.push({ page, id, categoryId, journalId: journal.id });
      }
    }
  }

  // Allocate all IDs before resolving forward links, including duplicate page IDs in different journals.
  for (const { page, id, categoryId, journalId } of pending) {
    const copy = page.toObject();
    delete copy._stats;
    delete copy.ownership;
    copy._id = id;
    copy.category = categoryId;
    copy.sort = (data.pages.length + 1) * 100000;
    for (const key of ["content", "markdown"]) {
      if (copy.text?.[key]) copy.text[key] = rewrite(copy.text[key], journalId, links);
    }
    data.pages.push(copy);
  }
  return data;
}
