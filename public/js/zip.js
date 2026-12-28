/**
 * Minimal zero-dependency ZIP reader & writer for browser environments.
 * Uses native Web Streams CompressionStream/DecompressionStream ('deflate-raw')
 * for DEFLATE and fast CRC32 + STORE for Wasmcraft resource packs & world saves.
 */

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[i] = c >>> 0;
  }
  return table;
})();

export function crc32(bytes) {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

const textDecoder = new TextDecoder();
const textEncoder = new TextEncoder();

async function inflateRaw(compressedBytes) {
  if (typeof DecompressionStream !== 'function') {
    throw new Error('Browser does not support DecompressionStream("deflate-raw")');
  }
  const stream = new Blob([compressedBytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  const ab = await new Response(stream).arrayBuffer();
  return new Uint8Array(ab);
}

async function deflateRaw(plainBytes) {
  if (typeof CompressionStream !== 'function') {
    return null;
  }
  const stream = new Blob([plainBytes]).stream().pipeThrough(new CompressionStream('deflate-raw'));
  const ab = await new Response(stream).arrayBuffer();
  return new Uint8Array(ab);
}

/**
 * Parses Central Directory of a ZIP ArrayBuffer/Uint8Array and returns Map<name, entryMeta>.
 */
export function parseZipIndex(bufferOrBytes) {
  const bytes = bufferOrBytes instanceof Uint8Array ? bufferOrBytes : new Uint8Array(bufferOrBytes);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  // Locate End of Central Directory (0x06054b50) within last 65KB
  const minOffset = Math.max(0, bytes.length - 65557);
  let eocdOffset = -1;
  for (let i = bytes.length - 22; i >= minOffset; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) {
    throw new Error('Invalid ZIP archive: End of Central Directory not found');
  }

  const totalEntries = view.getUint16(eocdOffset + 10, true);
  const cdSize = view.getUint32(eocdOffset + 12, true);
  const cdOffset = view.getUint32(eocdOffset + 16, true);
  const entries = new Map();

  let ptr = cdOffset;
  for (let i = 0; i < totalEntries && ptr + 46 <= cdOffset + cdSize; i++) {
    if (view.getUint32(ptr, true) !== 0x02014b50) {
      throw new Error('Invalid ZIP Central Directory signature');
    }
    const method = view.getUint16(ptr + 10, true);
    const crc = view.getUint32(ptr + 16, true);
    const compSize = view.getUint32(ptr + 20, true);
    const uncompSize = view.getUint32(ptr + 24, true);
    const nameLen = view.getUint16(ptr + 28, true);
    const extraLen = view.getUint16(ptr + 30, true);
    const commentLen = view.getUint16(ptr + 32, true);
    const localHeaderOffset = view.getUint32(ptr + 42, true);

    const name = textDecoder.decode(bytes.subarray(ptr + 46, ptr + 46 + nameLen));
    entries.set(name, { name, method, crc, compSize, uncompSize, localHeaderOffset });
    ptr += 46 + nameLen + extraLen + commentLen;
  }
  return { bytes, entries };
}

/**
 * Extracts one file from a parsed ZIP archive as Uint8Array.
 */
export async function extractZipEntry(zipIndex, name) {
  const entry = zipIndex.entries.get(name);
  if (!entry) return null;
  const { bytes } = zipIndex;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const lfh = entry.localHeaderOffset;
  if (view.getUint32(lfh, true) !== 0x04034b50) {
    throw new Error(`Invalid ZIP Local File Header for ${name}`);
  }
  const nameLen = view.getUint16(lfh + 26, true);
  const extraLen = view.getUint16(lfh + 28, true);
  const dataStart = lfh + 30 + nameLen + extraLen;
  const slice = bytes.subarray(dataStart, dataStart + entry.compSize);

  if (entry.method === 0) {
    return new Uint8Array(slice);
  }
  if (entry.method === 8) {
    return await inflateRaw(slice);
  }
  throw new Error(`Unsupported ZIP compression method ${entry.method} for ${name}`);
}

/**
 * Builds a standard ZIP Uint8Array from an Array of { name: string, data: Uint8Array | string }.
 * Defaults to STORE (method 0) when compress=false for fast Java/CheerpJ ZipFile reads.
 */
export async function buildZip(files, { compress = false } = {}) {
  const localChunks = [];
  const centralChunks = [];
  let offset = 0;

  for (const file of files) {
    const cleanName = file.name.replace(/^\/+/, '');
    const nameBytes = textEncoder.encode(cleanName);
    const plain = typeof file.data === 'string' ? textEncoder.encode(file.data) : new Uint8Array(file.data);
    const fileCrc = crc32(plain);

    let method = 0;
    let payload = plain;
    if (compress && plain.length > 64) {
      const deflated = await deflateRaw(plain);
      if (deflated && deflated.length < plain.length) {
        method = 8;
        payload = deflated;
      }
    }

    // Local File Header (30 bytes + name)
    const lfh = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(lfh.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true); // version needed
    lv.setUint16(6, 0x0800, true); // UTF-8 filename flag
    lv.setUint16(8, method, true);
    lv.setUint16(10, 0, true);
    lv.setUint16(12, 0x5421, true);
    lv.setUint32(14, fileCrc, true);
    lv.setUint32(18, payload.length, true);
    lv.setUint32(22, plain.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    lfh.set(nameBytes, 30);

    localChunks.push(lfh, payload);

    // Central Directory Header (46 bytes + name)
    const cdh = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(cdh.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, method, true);
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0x5421, true);
    cv.setUint32(16, fileCrc, true);
    cv.setUint32(20, payload.length, true);
    cv.setUint32(24, plain.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    cdh.set(nameBytes, 46);

    centralChunks.push(cdh);
    offset += lfh.length + payload.length;
  }

  let cdSize = 0;
  for (const c of centralChunks) cdSize += c.length;

  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, files.length, true);
  ev.setUint16(10, files.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  const totalSize = offset + cdSize + 22;
  const out = new Uint8Array(totalSize);
  let pos = 0;
  for (const chunk of localChunks) {
    out.set(chunk, pos);
    pos += chunk.length;
  }
  for (const chunk of centralChunks) {
    out.set(chunk, pos);
    pos += chunk.length;
  }
  out.set(eocd, pos);
  return out;
}
