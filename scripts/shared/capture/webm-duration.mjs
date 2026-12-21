// MediaRecorder emits streaming WebM. Read only the EBML header and Segment Info.
const HEADER_LIMIT = 64 * 1024;
const EBML = 0x1a45dfa3, SEGMENT = 0x18538067, INFO = 0x1549a966;
const SCALE = 0x2ad7b1, DURATION = 0x4489, CRC32 = 0xbf, VOID = 0xec;

function unsigned(bytes, start, end) {
  let value = 0;
  for (let i = start; i < end; i++) value = value * 256 + bytes[i];
  return value;
}

// EBML IDs retain the leading length bit. Sizes strip it and reserve all ones
// for unknown length, including the eight-byte marker used by Chromium.
function element(bytes, offset, limit = bytes.length) {
  const idLength = Math.clz32(bytes[offset]) - 23;
  const sizeOffset = offset + idLength;
  const length = Math.clz32(bytes[sizeOffset]) - 23;
  const start = sizeOffset + length;
  if (idLength > 4 || length > 8 || start > limit) return null;
  const id = unsigned(bytes, offset, sizeOffset);
  const mask = 0xff >> length;
  let size = bytes[sizeOffset] & mask;
  let unknown = size === mask;
  for (let i = sizeOffset + 1; i < start; i++) {
    size = size * 256 + bytes[i];
    unknown &&= bytes[i] === 0xff;
  }
  if (unknown) return { id, start, end: Infinity };
  if (start + size > limit) return null;
  return { id, sizeOffset, start, end: start + size };
}

export async function fixWebmDuration(blob, milliseconds) {
  if (!Number.isFinite(milliseconds) || milliseconds <= 0) return blob;
  const bytes = new Uint8Array(await blob.slice(0, HEADER_LIMIT).arrayBuffer());
  const header = element(bytes, 0);
  if (header?.id !== EBML || !Number.isFinite(header.end)) return blob;
  const segment = element(bytes, header.end);
  // Don't shift offsets in finalized files or files with a leading SeekHead.
  if (segment?.id !== SEGMENT || segment.end !== Infinity) return blob;
  let info = element(bytes, segment.start);
  while (info?.id === VOID && Number.isFinite(info.end)) info = element(bytes, info.end);
  if (info?.id !== INFO || !Number.isFinite(info.end)) return blob;

  let scale = 1_000_000;
  let duration;
  const view = new DataView(bytes.buffer);
  for (let pos = info.start; pos < info.end;) {
    const field = element(bytes, pos, info.end);
    if (!field || !Number.isFinite(field.end) || field.id === CRC32) return blob;
    const length = field.end - field.start;
    if (field.id === SCALE) {
      if (!length || length > 8) return blob;
      scale = unsigned(bytes, field.start, field.end);
      if (!scale || !Number.isSafeInteger(scale)) return blob;
    }
    if (field.id === DURATION) {
      if (duration || ![4, 8].includes(length)) return blob;
      const value = length === 4 ? view.getFloat32(field.start) : view.getFloat64(field.start);
      if (value > 0) return blob;
      duration = field;
    }
    pos = field.end;
  }

  const ticks = milliseconds * 1_000_000 / scale;
  const tail = blob.slice(info.end);
  if (duration) {
    if (duration.end - duration.start === 4) view.setFloat32(duration.start, ticks);
    else view.setFloat64(duration.start, ticks);
    return new Blob([bytes.subarray(0, info.end), tail], { type: blob.type });
  }

  // A three-byte EBML size accommodates the entire bounded header, even
  // when appending Duration crosses the original size field's capacity.
  const field = new Uint8Array([0x44, 0x89, 0x88, 0, 0, 0, 0, 0, 0, 0, 0]);
  new DataView(field.buffer).setFloat64(3, ticks);
  const size = info.end - info.start + field.length;
  const encoded = new Uint8Array([0x20 | (size >> 16), size >> 8, size]);
  return new Blob([bytes.subarray(0, info.sizeOffset), encoded,
    bytes.subarray(info.start, info.end), field, tail], { type: blob.type });
}
