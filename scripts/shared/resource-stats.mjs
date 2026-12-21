function count(collection) {
  if (!collection) return 0;
  if (Array.isArray(collection)) return collection.length;
  return collection.size ?? Object.keys(collection).length;
}

export function textureStats(collection) {
  if (!collection) return null;
  const textures = collection.values?.() ?? Object.values(collection);
  const seen = new Set();
  let bytes = 0;
  for (const texture of textures) {
    try {
      const base = texture.baseTexture ?? texture;
      const source = texture.source ?? base.resource ?? base;
      if (base.destroyed || source.destroyed || seen.has(source)) continue;
      const width = source.pixelWidth ?? base.realWidth ?? source.width ?? base.width;
      const height = source.pixelHeight ?? base.realHeight ?? source.height ?? base.height;
      if (!(width > 0 && height > 0)) continue;
      seen.add(source);
      const mipmaps = base.mipmap > 0 || source.autoGenerateMipmaps;
      bytes += Math.round(width * height * 4 * (mipmaps ? 4 / 3 : 1));
    } catch {
      // A texture may already have been disposed during a scene change.
    }
  }
  return { count: seen.size, bytes };
}

export function renderStats({ stage, renderer }) {
  const shader = renderer?.shader;
  const compiled = count(shader?.programs) || count(shader?._programs) || count(shader?.glProgramData);
  const programs = new Set();
  function track(shader) {
    const program = shader?.glProgram ?? shader?.program;
    if (program) programs.add(program);
  }

  let objects = 0;
  const stack = stage ? [stage] : [];
  while (stack.length) {
    const node = stack.pop();
    if (!node) continue;
    objects++;
    if (!compiled) {
      track(node.shader);
      track(node._shader);
      if (Array.isArray(node.filters)) {
        for (const filter of node.filters) track(filter);
      }
    }
    for (const child of node.children ?? []) stack.push(child);
  }
  return {
    objects,
    programs: compiled || programs.size,
    buffers: count(renderer?.buffer?.managedBuffers) || count(renderer?.geometry?.managedGeometries),
    textures: textureStats(renderer?.texture?.managedTextures)
  };
}

const gpuNames = new WeakMap();

export function gpuName(renderer) {
  const gl = renderer?.gl ?? renderer?.context?.gl;
  if (!gl) return null;
  if (!gpuNames.has(gl)) {
    let name = null;
    try {
      const info = gl.getExtension("WEBGL_debug_renderer_info");
      if (info) name = gl.getParameter(info.UNMASKED_RENDERER_WEBGL);
    } catch {
      // Browser privacy settings may prevent renderer identification.
    }
    gpuNames.set(gl, name);
  }
  return gpuNames.get(gl);
}

export function storageBytes(client) {
  try {
    const storage = client.localStorage;
    let bytes = 0;
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i);
      if (key != null) bytes += 2 * (key.length + (storage.getItem(key)?.length ?? 0));
    }
    return bytes;
  } catch {
    return null;
  }
}

export function windowCount({ ui, foundry }) {
  const windows = new Set(Object.values(ui?.windows ?? {}));
  for (const app of foundry.applications.instances?.values() ?? []) {
    if (app.rendered && app.options?.window?.frame !== false) windows.add(app);
  }
  return windows.size;
}
