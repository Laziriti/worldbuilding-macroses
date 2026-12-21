export function bindZoom(root, key) {
  const reset = root.querySelector(".zoom-reset");
  let scale = Number(localStorage.getItem(key)) || 1;
  function apply(value) {
    scale = Math.round(Math.max(0.8, Math.min(1.5, value)) * 100) / 100;
    root.style.setProperty("--wbm-scale", scale);
    reset.textContent = Math.round(scale * 100) + "%";
    localStorage.setItem(key, scale);
  }
  root.querySelector(".zoom-out").onclick = () => apply(scale - 0.1);
  root.querySelector(".zoom-in").onclick = () => apply(scale + 0.1);
  reset.onclick = () => apply(1);
  apply(scale);
}
