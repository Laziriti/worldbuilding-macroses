import { t } from "../core/i18n.mjs";

const headings = "h1,h2,h3,h4,h5,h6";

function parse(html) {
  return new DOMParser().parseFromString(html, "text/html").body;
}

// Reopen only the ancestors needed on each side of a nested boundary.
function splitNodes(body, boundaries, keepBoundary) {
  const parts = [];
  let output, copies;
  function flush() {
    if (output?.innerHTML.trim()) parts.push(output);
    output = body.cloneNode(false);
    copies = new Map([[body, output]]);
  }
  function parentCopy(node) {
    if (!copies.has(node)) copies.set(node, parentCopy(node.parentNode).appendChild(node.cloneNode(false)));
    return copies.get(node);
  }
  const containers = new Set();
  for (const node of boundaries) {
    for (let p = node.parentNode; p !== body; p = p.parentNode) containers.add(p);
  }
  function visit(node) {
    if (boundaries.has(node)) {
      flush();
      if (!keepBoundary) return;
    }
    if (containers.has(node)) node.childNodes.forEach(visit);
    else if (node.nodeType !== 3 || node.textContent.trim() || copies.has(node.parentNode)) {
      parentCopy(node.parentNode).append(node.cloneNode(true));
    }
  }
  flush();
  body.childNodes.forEach(visit);
  flush();
  return parts;
}

export function splitHTML(html, { splitMode, headingLevels, customMarker, regexPattern }) {
  const byHeading = splitMode === "headings";
  let parts;
  if (byHeading || splitMode === "hr") {
    const body = parse(html);
    const boundaries = new Set([...body.querySelectorAll(byHeading ? headings : "hr")]
      .filter(el => !byHeading || (el.textContent.trim() && headingLevels.includes(+el.tagName[1]))));
    if (byHeading && !boundaries.size) return [];
    parts = splitNodes(body, boundaries, byHeading);
  } else {
    const regex = splitMode === "regex";
    if (!(regex ? regexPattern : customMarker)) return [];
    if (regex) {
      // Capturing groups must not turn into additional pages.
      const chunks = [];
      let start = 0;
      for (const match of html.matchAll(new RegExp(regexPattern, "gi"))) {
        chunks.push(html.slice(start, match.index));
        start = match.index + match[0].length;
      }
      parts = [...chunks, html.slice(start)];
    } else parts = html.split(customMarker);
    parts = parts.filter(chunk => chunk.trim()).map(parse);
  }
  return parts.map((body, i) => {
    const heading = [...body.querySelectorAll(headings)].find(el =>
      el.textContent.trim() && (!byHeading || headingLevels.includes(+el.tagName[1])));
    const title = heading?.textContent.trim() || (byHeading ? t("splitIntro") : t("splitSection", { n: i + 1 }));
    const raw = body.innerHTML.trim();
    heading?.remove();
    return { title, level: heading ? +heading.tagName[1] : 0, raw, stripped: body.innerHTML.trim() };
  });
}

export function describe(section, removeHeading) {
  section.content = removeHeading ? section.stripped : section.raw;
  const body = parse(section.content);
  for (const block of body.querySelectorAll("p,div,li,br,td,hr," + headings)) block.after(" ");
  section.snippet = body.textContent.trim().replace(/\s+/g, " ");
  section.words = section.snippet ? section.snippet.split(" ").length : 0;
  section.bytes = new Blob([section.content]).size;
}

export function buildPages(sections, settings, journal, offset = 0) {
  const selected = sections.filter(s => s.included);
  const min = selected.reduce((level, s) => Math.min(level, s.level || 6), 6);
  return selected.map((s, i) => {
    const vars = { heading: s.title, n: i + 1, nn: String(i + 1).padStart(2, "0"),
      journal: journal.name, page: s.sourceName, level: s.level ? "H" + s.level : "" };
    const name = s.custom || settings.namingTemplate.replace(/\{(heading|nn?|journal|page|level)\}/gi,
      (_, key) => vars[key.toLowerCase()]).trim() || t("splitPage", { n: i + 1 });
    const level = settings.preserveHierarchy && s.level ? s.level - min + 1 : 1;
    const page = { name, type: s.type, sort: offset + (i + 1) * 100000, title: { show: true, level } };
    if (s.type === "text") page.text = { content: s.content, format: s.format };
    return page;
  });
}

// Keep originals when any part was excluded, had no match or became a blank non-text page.
export function deletableIds(sources, sections) {
  const used = new Set(), incomplete = new Set();
  for (const section of sections) {
    for (const id of section.ids) {
      used.add(id);
      if (!section.included || section.type !== "text") incomplete.add(id);
    }
  }
  return sources.filter(s => used.has(s.id) && !incomplete.has(s.id)).map(s => s.id);
}
