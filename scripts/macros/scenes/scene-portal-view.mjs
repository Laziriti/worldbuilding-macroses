import { t } from "../../shared/core/i18n.mjs";
import { defaults, choices } from "../../shared/scene-portals.mjs";

export const msg = (key, data) => t("portal_" + key, data);
export const escape = value => foundry.utils.escapeHTML(String(value ?? ""));
export const label = (key, data) => escape(msg(key, data));

const button = (key, icon, full = false) => `<button type="button" data-op="${key}"
  title="${label(key)}" aria-label="${label(key)}"><i class="fa-solid fa-${icon}"></i>${full ? `<span>${label(key)}</span>` : ""}</button>`;

function field(key) {
  const title = label(key);
  if (typeof defaults[key] === "boolean") {
    return `<label class="sp-check"><input type="checkbox" name="${key}">${title}</label>`;
  }
  const input = choices[key]
    ? `<select name="${key}">${choices[key].map(v => `<option value="${v}">${label(v)}</option>`).join("")}</select>`
    : `<input name="${key}" ${key === "image" ? 'type="text"' : 'type="number" min="20" max="3000" step="10"'}>`;
  return `<label>${title}${input}</label>`;
}

export function markup() {
  const wrapper = document.createElement("div");
  wrapper.className = "wb-portals";
  wrapper.innerHTML = `
    <div class="sp-tools">
      <div>${button("select", "arrow-pointer", true)}${button("link", "arrow-right", true)}
        ${button("bilink", "arrows-left-right", true)}${button("unlink", "link-slash", true)}</div>
      <div>${button("undo", "rotate-left")}${button("redo", "rotate-right")}
        ${button("level", "layer-group")}${button("remove", "trash")}
        ${button("layout", "diagram-project")}${button("fit", "expand")}</div>
      <div>${button("save", "floppy-disk")}${button("load", "folder-open")}
        ${button("export", "file-export")}${button("import", "file-import")}
        <input hidden type="file" accept=".json,application/json"></div>
      ${button("sync", "wand-magic-sparkles", true)}
    </div>
    <div class="sp-main">
      <div class="sp-work">
        <div class="sp-board" tabindex="0" aria-label="${label("drop")}">
          <div class="sp-world">
            <svg width="1" height="1" xmlns="http://www.w3.org/2000/svg"></svg>
            <div class="sp-cards"></div>
          </div>
          <div class="sp-empty"><i class="fa-solid fa-route"></i>${label("drop")}</div>
          <div class="sp-help">${label("help")}</div>
        </div>
        <footer><span role="status"></span><span class="sp-count"></span></footer>
      </div>
      <aside>
        <section><h3><i class="fa-solid fa-door-open"></i> ${label("tile")}</h3>
          <div class="sp-sizes">${field("width")}${field("height")}</div>
          ${Object.keys(defaults).slice(2).map(field).join("")}
        </section>
        <section>${button("purge", "broom", true)}${button("clear", "eraser", true)}</section>
        <section><h3>${label("how")}</h3><p>${label("guide")}</p><p>${label("access")}</p></section>
      </aside>
    </div>`;
  return wrapper;
}

export const W = 230, H = 84;

export function refreshCards(root, nodes) {
  root.querySelector(".sp-empty").hidden = !!nodes.size;
  root.querySelector(".sp-cards").innerHTML = Array.from(nodes, ([id, { scene, level }]) => {
    const src = scene.thumbnail || scene.thumb || level.background?.src || level.foreground?.src || defaults.image;
    return `<div class="sp-card" data-node="${escape(id)}" title="${escape(scene.name)}">
      <img draggable="false" src="${escape(src)}" alt="">
      <strong>${escape(scene.name)}</strong><span>${escape(level.name)}</span>
      <small>${label("heightRange", { low: level.elevation?.bottom ?? "?", high: level.elevation?.top ?? "?" })}</small>
    </div>`;
  }).join("");
}

function endpoint(a, b) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const scale = 1 / (Math.max(Math.abs(dx) / (W / 2), Math.abs(dy) / (H / 2)) || 1);
  return { x: a.x + dx * scale, y: a.y + dy * scale };
}

function arrow(p, q, zoom) {
  const angle = Math.atan2(p.y - q.y, p.x - q.x);
  return [-0.5, 0.5].map(offset => `M${p.x} ${p.y} l${-12 * Math.cos(angle + offset) / zoom} ${-12 * Math.sin(angle + offset) / zoom}`).join(" ");
}

export function draw(board, { nodes, connections, camera }, { selected, edge, source, pointer, mode }) {
  const { x, y, zoom } = camera;
  board.style.backgroundPosition = `${x}px ${y}px`;
  board.style.backgroundSize = `${50 * zoom}px ${50 * zoom}px`;
  board.querySelector(".sp-world").style.transform = `translate(${x}px,${y}px) scale(${zoom})`;
  for (const card of board.querySelectorAll("[data-node]")) {
    const id = card.dataset.node, node = nodes.get(id);
    card.style.transform = `translate(${node.x - W / 2}px,${node.y - H / 2}px)`;
    card.classList.toggle("chosen", id === (source || selected));
  }
  const lines = connections.map(({ id, from, to, bidirectional }) => {
    const a = nodes.get(from), b = nodes.get(to);
    const start = endpoint(a, b), end = endpoint(b, a);
    const path = `M${start.x} ${start.y} L${end.x} ${end.y}`;
    return `<g data-edge="${escape(id)}" class="${id === edge ? "chosen" : bidirectional ? "both" : ""}">
      <path d="${path}" stroke="transparent" stroke-width="20" vector-effect="non-scaling-stroke"/>
      <path d="${path} ${arrow(end, start, zoom)} ${bidirectional ? arrow(start, end, zoom) : ""}"
        stroke="currentColor" stroke-width="3" vector-effect="non-scaling-stroke"/></g>`;
  });
  if (source && pointer && nodes.has(source)) {
    const p = endpoint(nodes.get(source), pointer);
    lines.push(`<path d="M${p.x} ${p.y} L${pointer.x} ${pointer.y}" stroke="${mode === "bilink" ? "#6bd780" : "#5da9df"}"
      stroke-dasharray="8 6" stroke-width="2" vector-effect="non-scaling-stroke" pointer-events="none"/>`);
  }
  board.querySelector("svg").innerHTML = lines.join("");
}
