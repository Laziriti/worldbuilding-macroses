import { t } from "../../shared/core/i18n.mjs";
import { presets, startPlacement } from "../../shared/light-placement.mjs";

const flag = "light-macro-presets";
const keepKey = "light-macro-keep-open";
const text = (key, data) => t("light_" + key, data);
let closePrevious;

function form(levels, tagger) {
  const escape = foundry.utils.escapeHTML;
  const label = key => escape(text(key));
  const button = key => `<button type="button" data-btn="${key}">${label(key)}</button>`;
  const check = key => `<label><input type="checkbox" name="${key}"> ${label(key)}</label>`;
  const number = (key, min = 0, max = "", step = "any") => `<label>${label(key)}
    <input required type="number" name="${key}" min="${min}" max="${max}" step="${step}"></label>`;
  const range = (key, min = 0, max = 1, step = 0.01) => `<label class="slider">${label(key)}
    <input type="range" name="${key}" min="${min}" max="${max}" step="${step}"><output></output></label>`;
  return `<div class="wb-lights">
    ${check("keep")}
    <div class="choices" data-default></div>
    <strong>${label("custom")}</strong>
    <div class="choices" data-custom></div>
    <div class="row"><input type="text" name="name" maxlength="20" placeholder="${label("name")}" aria-label="${label("name")}">
      ${button("save")}${button("update")}${button("delete")}</div>
    ${button("import")}
    <div class="basic">
      ${number("bright")}${number("dim")}${number("priority", "", "", 1)}
      ${number("angle", 0, 360)}${number("rotation", 0, 360)}
      <label>${label("color")}<input type="color" name="color"></label>
    </div>
    ${range("alpha")}
    <details><summary>${label("advanced")}</summary>
      ${range("luminosity")}${range("attenuation")}
      <div class="row">${check("walls")}${check("hidden")}</div>
    </details>
    <details><summary>${label("darkness")}</summary>
      ${check("negative")}${range("min")}${range("max")}
    </details>
    <details><summary>${label("animation")}</summary>
      <select name="type" aria-label="${label("animation")}"><option value="">${label("none")}</option></select>
      ${range("speed", 1, 10, 1)}${range("intensity", 1, 10, 1)}${check("reverse")}
    </details>
    ${levels.length ? `<label>${label("levels")}<select name="mode">
      ${["current", "all", "select"].map(key => `<option value="${key}">${label(key)}</option>`).join("")}
    </select></label><div data-levels hidden>${levels.map(l =>
      `<label><input type="checkbox" name="level" value="${escape(l.id)}"> ${escape(l.name)}
      (${escape(String(l.elevation?.bottom ?? 0))}–${escape(String(l.elevation?.top ?? "?"))})</label>`).join("")}</div>` : ""}
    ${tagger ? `<div class="row"><input name="tag" type="text" placeholder="${label("tags")}" aria-label="${label("tags")}">
      ${button("add")}${button("clear")}</div><div data-tags></div>` : ""}
    ${button("start")}
  </div>`;
}

function bind(root, { user, scene, canvas, tagger, start, refresh, valid }) {
  const find = selector => root.querySelector(selector);
  const field = key => find(`[name="${key}"]`);
  const button = key => find(`[data-btn="${key}"]`);
  const custom = new Map(Object.entries(user.getFlag("world", flag) ?? {}));
  let selected, tags = [], settings;
  const animations = field("type");
  for (const [key, config] of Object.entries(globalThis.CONFIG?.Canvas?.lightAnimations ?? {})) {
    animations.add(new Option(game.i18n.localize(config.label), key));
  }
  field("keep").checked = localStorage.getItem(keepKey) === "true";

  function renderTags() {
    if (!tagger) return;
    find("[data-tags]").replaceChildren(...tags.map((tag, index) => {
      const chip = document.createElement("button");
      chip.type = "button";
      chip.textContent = tag + " ×";
      chip.onclick = () => { tags.splice(index, 1); renderTags(); changed(); };
      return chip;
    }));
  }

  function renderPresets() {
    function choice(key, p, title) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.dataset.preset = key;
      btn.textContent = title;
      btn.title = `${title} · ${p.bright}/${p.dim} ${scene.grid?.units ?? ""} · ${p.angle}°`;
      btn.style.setProperty("--swatch", p.color);
      btn.setAttribute("aria-pressed", String(key === selected));
      btn.onclick = () => load(key, p);
      return btn;
    }
    find("[data-default]").replaceChildren(...Object.entries(presets).map(([k, p]) => choice(k, p, text(k))));
    find("[data-custom]").replaceChildren(...(custom.size
      ? Array.from(custom, ([k, p]) => choice(k, p, p.name)) : [text("empty")]));
    button("update").disabled = button("delete").disabled = !custom.has(selected);
    field("name").value = custom.get(selected)?.name ?? "";
  }

  function load(key, p) {
    selected = key;
    const type = p.animation?.type || "";
    if (type && !Array.from(animations.options).some(o => o.value === type)) animations.add(new Option(type, type));
    const values = { ...presets.torch, ...presets.torch.darkness, ...presets.torch.animation,
      ...p, ...p.darkness, ...p.animation, type };
    for (const input of root.querySelectorAll(".basic input, details input, details select, [name=alpha]")) {
      const value = values[input.name];
      if (input.type === "checkbox") input.checked = !!value;
      else input.value = value ?? (input.type === "color" ? "#000000" : 0);
    }
    tags = Array.isArray(p.tags) ? [...p.tags] : [];
    renderTags();
    renderPresets();
    changed();
  }

  function changed(target) {
    const min = field("min"), max = field("max");
    if (+min.value > +max.value) {
      if (target === max) max.value = min.value;
      else min.value = max.value;
    }
    for (const input of root.querySelectorAll('[type="range"]')) input.nextElementSibling.value = input.value;
    if (field("mode")) find("[data-levels]").hidden = field("mode").value !== "select";
    const n = key => field(key).valueAsNumber;
    settings = find(".basic :invalid") ? null : {
      bright: n("bright"), dim: n("dim"), angle: n("angle"), rotation: n("rotation"),
      color: field("color").value, alpha: n("alpha"), priority: n("priority"),
      walls: field("walls").checked, hidden: field("hidden").checked, negative: field("negative").checked,
      luminosity: n("luminosity"), attenuation: n("attenuation"),
      darkness: { min: n("min"), max: n("max") },
      animation: { type: animations.value, speed: n("speed"), intensity: n("intensity"), reverse: field("reverse").checked },
      tags: [...tags]
    };
    refresh();
  }

  function read(validate) {
    if (!settings) {
      if (validate) find(".basic :invalid")?.reportValidity();
      return null;
    }
    if (!validate) return { settings };
    const mode = field("mode")?.value ?? "all";
    const ids = mode === "current" ? [canvas.level?.id ?? canvas.level?._id] :
      mode === "select" ? Array.from(root.querySelectorAll("[name=level]:checked"), el => el.value) : [];
    if (mode !== "all" && (!ids.length || ids.some(id => !scene.levels.contents.some(l => l.id === id)))) {
      ui.notifications.warn(text("missing"));
      return null;
    }
    return { settings, levels: ids };
  }

  root.oninput = ({ target }) => {
    if (target === field("keep")) localStorage.setItem(keepKey, String(target.checked));
    changed(target);
  };
  root.onkeydown = event => {
    if (event.key !== "Enter" || event.target.tagName !== "INPUT") return;
    event.preventDefault();
    event.stopPropagation();
    if (event.target === field("tag")) button("add").click();
    if (event.target === field("name")) button("save").click();
  };
  if (tagger) {
    button("add").onclick = () => {
      const tag = field("tag").value.trim();
      if (tag && !tags.includes(tag)) tags.push(tag);
      field("tag").value = "";
      renderTags();
      changed();
    };
    button("clear").onclick = () => { tags = []; renderTags(); changed(); };
  }
  button("import").onclick = () => {
    const doc = canvas.lighting?.controlled?.[0]?.document;
    if (!doc?.config) return ui.notifications.warn(text("choose"));
    const cfg = doc.config.toObject?.() ?? doc.config;
    load(null, { ...cfg, color: cfg.color?.toString() || "#000000", rotation: doc.rotation ?? 0,
      walls: doc.walls !== false, hidden: doc.hidden, tags: doc.flags?.tagger?.tags });
  };

  async function edit(action) {
    if (!valid()) return;
    const key = action === "save" ? "custom_" + foundry.utils.randomID() : selected;
    if (action !== "save" && !custom.has(key)) return;
    if (action === "delete") {
      const confirmed = await foundry.applications.api.DialogV2.confirm({
        window: { title: text("delete") },
        content: foundry.utils.escapeHTML(text("confirm", { name: custom.get(key).name })),
        defaultYes: false
      });
      if (!confirmed || !valid()) return;
      await user.unsetFlag("world", flag + "." + key);
      custom.delete(key);
      if (selected === key) load("torch", presets.torch);
      else renderPresets();
      return;
    }
    const name = field("name").value.trim();
    if (!name) {
      field("name").focus();
      return ui.notifications.warn(text("name"));
    }
    if (!settings) return find(".basic :invalid")?.reportValidity();
    const entry = { ...settings, name };
    await user.setFlag("world", flag + "." + key, entry);
    custom.set(key, entry);
    selected = key;
    renderPresets();
    ui.notifications.info(text("saved"));
  }
  for (const action of ["save", "update", "delete"]) {
    button(action).onclick = async () => {
      try { await edit(action); } catch (error) { fail(error); }
    };
  }
  button("start").onclick = () => {
    if (valid()) start(field("keep").checked);
  };
  load("torch", presets.torch);
  return {
    read,
    sync(cfg) {
      settings = cfg;
      for (const key of ["bright", "dim", "rotation"]) field(key).value = cfg[key];
    },
    running(value) { button("start").textContent = text(value ? "stop" : "start"); }
  };
}

function fail(error) {
  console.error("Place Lights", error);
  ui.notifications.error(text("error"));
}

export async function placeLights() {
  closePrevious?.();
  const { game, canvas, ui, foundry, Hooks, PIXI } = globalThis;
  const Dialog = foundry?.applications?.api?.DialogV2;
  const user = game?.user, scene = canvas?.scene, stage = canvas?.stage;
  if (!user?.isGM || !canvas?.ready || !scene?.createEmbeddedDocuments || !stage?.on ||
      !stage.off || !stage.addChild || !Dialog || !PIXI?.Graphics) {
    ui?.notifications?.warn(text(user?.isGM ? "unavailable" : "gm"));
    return null;
  }
  const tagger = game.modules?.get("tagger")?.active;
  const dialog = new Dialog({
    modal: false,
    window: { title: text("title"), icon: "fas fa-lightbulb", resizable: true },
    position: { width: 510, height: "auto" },
    content: form(scene.levels?.contents ?? [], tagger),
    buttons: [{ action: "close", label: t("close"), icon: "fas fa-times" }]
  });
  let controls, placement, detached = false;
  const valid = () => closePrevious === cleanup && user.isGM && canvas.ready && canvas.scene === scene && canvas.stage === stage;
  const hook = Hooks?.on("canvasTearDown", cleanup);
  closePrevious = cleanup;

  function cleanup() {
    if (closePrevious !== cleanup) return;
    closePrevious = null;
    if (hook != null) Hooks.off("canvasTearDown", hook);
    placement?.dispose(false);
    placement = null;
    if (!detached) void dialog.close();
  }

  function stop() {
    placement?.dispose(true);
    placement = null;
    if (detached) cleanup();
    else controls.running(false);
  }

  function start(keep) {
    if (placement) return stop();
    if (!controls.read(true)) return;
    placement = startPlacement({ canvas, read: controls.read, sync: controls.sync, stop, fail });
    controls.running(true);
    if (!keep) {
      detached = true;
      void dialog.close();
    }
  }

  dialog.addEventListener("close", () => {
    if (detached) return;
    detached = true;
    cleanup();
  }, { once: true });
  dialog.addEventListener("render", () => {
    controls = bind(dialog.element.querySelector(".wb-lights"), {
      user, scene, canvas, tagger, start, valid, refresh: () => placement?.refresh()
    });
  }, { once: true });
  try {
    await dialog.render({ force: true });
    return dialog;
  } catch (error) {
    cleanup();
    throw error;
  }
}
