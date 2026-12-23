/**
 * Browsers write WebM while recording, before they know how long it will be, so the file has no length: players
 * show no total time and cannot jump. This writes the length into the file's Info block. MP4 does not need it.
 * Pure (tests/unit/recordVideo.test.ts).
 */
const SEGMENT = 0x18538067;
const INFO = 0x1549a966;
const TIMECODE_SCALE = 0x2ad7b1;
const DURATION = 0x4489;
/** Blocks holding byte positions of others: nothing may be moved after these. */
const POSITIONS = new Set([0x114d9b74 /* SeekHead */, 0x1c53bb6b /* Cues */]);
const CLUSTER = 0x1f43b675;

interface Block {
  id: number;
  /** Where its size field starts, where its content starts, and its content's length (Infinity: not known). */
  sizeAt: number;
  at: number;
  size: number;
}

function readBlock(b: Uint8Array, pos: number): Block | null {
  const lead = b[pos];
  if (lead === undefined || lead === 0) return null;
  const idLen = Math.clz32(lead) - 23;
  if (idLen > 4 || pos + idLen >= b.length) return null;
  let id = 0;
  for (let i = 0; i < idLen; i++) id = id * 256 + b[pos + i]!;
  const sizeAt = pos + idLen;
  const first = b[sizeAt]!;
  if (first === 0) return null;
  const len = Math.clz32(first) - 23;
  if (sizeAt + len > b.length) return null;
  let size = first & (0xff >> len);
  let unknown = size === 0xff >> len;
  for (let i = 1; i < len; i++) {
    const v = b[sizeAt + i]!;
    size = size * 256 + v;
    if (v !== 0xff) unknown = false;
  }
  return { id, sizeAt, at: sizeAt + len, size: unknown ? Infinity : size };
}

/** An 8-byte size field. */
function sizeField(n: number): Uint8Array {
  const out = new Uint8Array(8);
  new DataView(out.buffer).setBigUint64(0, (1n << 56n) | BigInt(n));
  return out;
}

/**
 * The start of a WebM file with its length written in, or null when that is not needed or not safe.
 * `head` must hold everything up to the first picture data (a few hundred bytes).
 */
export function withDuration(head: Uint8Array, durationMs: number): Uint8Array<ArrayBuffer> | null {
  const ebml = readBlock(head, 0);
  if (!ebml || ebml.id !== 0x1a45dfa3) return null;
  const segment = readBlock(head, ebml.at + ebml.size);
  if (!segment || segment.id !== SEGMENT) return null;
  let sawPositions = false;
  for (let pos = segment.at; pos < head.length; ) {
    const block = readBlock(head, pos);
    if (!block || block.id === CLUSTER || block.size === Infinity) return null;
    if (POSITIONS.has(block.id)) sawPositions = true;
    if (block.id !== INFO) {
      pos = block.at + block.size;
      continue;
    }
    const end = block.at + block.size;
    if (end > head.length) return null;
    let scale = 1_000_000; // nanoseconds per unit; the format's default is 1 ms
    let found: Block | null = null;
    for (let p = block.at; p < end; ) {
      const el = readBlock(head, p);
      if (!el || el.at + el.size > end) return null;
      if (el.id === TIMECODE_SCALE) {
        scale = 0;
        for (let i = 0; i < el.size; i++) scale = scale * 256 + head[el.at + i]!;
      } else if (el.id === DURATION) found = el;
      p = el.at + el.size;
    }
    if (!scale) return null;
    const units = (durationMs * 1e6) / scale;
    if (found) {
      // There already: fill it in if it is empty.
      const out = new Uint8Array(head);
      const view = new DataView(out.buffer);
      const old = found.size === 8 ? view.getFloat64(found.at) : found.size === 4 ? view.getFloat32(found.at) : 1;
      if (old > 0) return null;
      if (found.size === 8) view.setFloat64(found.at, units);
      else view.setFloat32(found.at, units);
      return out;
    }
    // A Segment of known length would need changing too, and positions elsewhere would be off: leave such a file alone.
    if (sawPositions || segment.size !== Infinity) return null;
    const duration = new Uint8Array(11);
    duration.set([0x44, 0x89, 0x88]);
    new DataView(duration.buffer).setFloat64(3, units);
    const size = sizeField(block.size + duration.length);
    const out = new Uint8Array(head.length + (size.length - (block.at - block.sizeAt)) + duration.length);
    let w = 0;
    for (const part of [head.subarray(0, block.sizeAt), size, head.subarray(block.at, end), duration, head.subarray(end)]) {
      out.set(part, w);
      w += part.length;
    }
    return out;
  }
  return null;
}

/** The same video with its length written in (or the video as it came). Reads only the first 64 KB. */
export async function patchWebmDuration(video: Blob, durationMs: number): Promise<Blob> {
  const head = new Uint8Array(await video.slice(0, 65_536).arrayBuffer());
  const patched = withDuration(head, durationMs);
  return patched ? new Blob([patched, video.slice(head.length)], { type: video.type }) : video;
}
