function contains(points, { x, y }) {
  let inside = false;
  for (let i = 0, j = points.length - 2; i < points.length; j = i, i += 2) {
    const ax = points[j], ay = points[j + 1], bx = points[i], by = points[i + 1];
    if ((ay > y) !== (by > y) && x < ax + (bx - ax) * (y - ay) / (by - ay)) inside = !inside;
  }
  return inside;
}

function highlight(graphics, room, rooms, outer) {
  const color = room ? 0xffff00 : 0x00ccff;
  const points = room?.points ?? outer;
  graphics.clear();
  if (graphics.poly) {
    graphics.poly(points).fill({ color, alpha: 0.3 });
    if (!room) for (const hole of rooms) graphics.poly(hole.points).cut();
    graphics.poly(points);
    if (!room) for (const hole of rooms) graphics.poly(hole.points);
    graphics.stroke({ width: 4, color, alpha: 0.8 });
  } else {
    graphics.lineStyle(4, color, 0.8).beginFill(color, 0.3).drawPolygon(points);
    if (!room) for (const hole of rooms) graphics.beginHole().drawPolygon(hole.points).endHole();
    graphics.endFill();
  }
}

export async function pickRoom({ stage, rooms, outer, PIXI, window, Hooks }) {
  const preview = new PIXI.Graphics();
  preview.eventMode = "none";
  preview.zIndex = 10000;
  let hovered;
  let finish, fail;
  const result = new Promise((resolve, reject) => { finish = resolve; fail = reject; });
  const cancel = () => finish(null);
  function key(event) {
    if (event.key !== "Escape") return;
    event.stopImmediatePropagation();
    cancel();
  }
  function pointer(event, down = false) {
    try {
      if (down) {
        if (event.button !== 0 && event.button !== 2) return;
        event.stopPropagation();
        if (event.button === 2) return cancel();
      }
      const pos = event.getLocalPosition(stage);
      if (!contains(outer, pos)) {
        hovered = undefined;
        preview.clear();
        return;
      }
      // Rooms are sorted by area, so nested outlines select the smallest match.
      const room = rooms.find(r => contains(r.points, pos)) ?? null;
      if (down) return finish({ room });
      if (room === hovered) return;
      hovered = room;
      highlight(preview, room, rooms, outer);
    } catch (error) {
      fail(error);
    }
  }
  const handlers = { pointermovecapture: pointer, pointerdowncapture: event => pointer(event, true), pointercancel: cancel };
  try {
    stage.addChild(preview);
    for (const [type, handler] of Object.entries(handlers)) stage.on(type, handler);
    window.addEventListener("keydown", key, true);
    window.addEventListener("blur", cancel);
    Hooks.on("canvasTearDown", cancel);
    return await result;
  } finally {
    Hooks.off("canvasTearDown", cancel);
    window.removeEventListener("keydown", key, true);
    window.removeEventListener("blur", cancel);
    for (const [type, handler] of Object.entries(handlers)) stage.off(type, handler);
    if (!preview.destroyed) {
      stage.removeChild(preview);
      preview.destroy();
    }
  }
}
