import { t } from "../core/i18n.mjs";

export function previewPlayer(root, { report, onVolume }) {
  const panel = root.querySelector(".mm-player");
  const seek = panel.querySelector(".seek");
  const volume = panel.querySelector(".volume");
  let audio, uuid;
  const time = s => Math.floor(s / 60) + ":" + String(Math.floor(s % 60)).padStart(2, "0");
  function mark() {
    for (const button of root.querySelectorAll('[data-mm="preview"]')) {
      const active = (button.dataset.uuid ?? button.closest(".mm-item").ref.uuid) === uuid;
      button.classList.toggle("active", active);
      button.firstElementChild.className = "fas fa-" + (active ? "stop" : "play");
    }
  }
  function stop({ repaint = true } = {}) {
    const old = audio;
    audio = uuid = null;
    panel.hidden = true;
    old?.pause();
    old?.removeAttribute("src");
    old?.load();
    if (repaint) mark();
  }
  function adjust() {
    const v = Number(volume.value);
    if (audio) audio.volume = foundry.audio?.AudioHelper?.inputToVolume?.(v) ?? v;
  }
  volume.oninput = () => {
    adjust();
    onVolume?.(Number(volume.value));
  };
  seek.oninput = () => { if (audio) audio.currentTime = Number(seek.value); };
  async function start(ref, initialVolume) {
    if (uuid === ref.uuid) return stop();
    if (!ref.doc.path) throw Error(t("musicFile"));
    stop({ repaint: false });
    const sound = audio = new Audio(ref.doc.path);
    uuid = ref.uuid;
    if (Number.isFinite(initialVolume)) volume.value = initialVolume;
    adjust();
    panel.hidden = false;
    panel.querySelector("strong").textContent = ref.doc.name;
    function update() {
      if (sound !== audio) return;
      const duration = Number.isFinite(sound.duration) ? sound.duration : 0;
      seek.max = duration;
      seek.value = sound.currentTime;
      panel.querySelector("output").textContent = time(sound.currentTime) + " / " + time(duration);
      panel.querySelector("button i").className = "fas fa-" + (sound.paused ? "play" : "pause");
    }
    sound.onloadedmetadata = sound.ontimeupdate = sound.onpause = sound.onplay = update;
    sound.onended = () => { if (audio === sound) stop(); };
    sound.onerror = () => {
      if (audio !== sound) return;
      stop();
      report(Error(t("musicAudioError")));
    };
    update();
    mark();
    try { await sound.play(); } catch (error) {
      if (audio === sound) { stop(); throw error; }
    }
  }
  return { start, stop, mark, get uuid() { return uuid; },
    toggle: () => audio?.paused ? audio.play() : audio?.pause() };
}
