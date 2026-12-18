// Minimal ZIP writer for already-compressed files (PDFs, JPEG/PNG receipts).
//
// Entries are STORED (no deflate): these formats barely compress, and the
// browser pack builder (JSZip's default) stores them too, so the archive is
// the same size and opens in any unzip tool. Pure and dependency-free so it
// runs in Edge Functions and in vitest alike.

export interface ZipEntry {
  /** Path inside the archive. A trailing "/" makes a directory entry. */
  name: string;
  data?: Uint8Array;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i++) crc = CRC_TABLE[(crc ^ data[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function dosDateTime(d: Date): { time: number; date: number } {
  const year = Math.max(1980, d.getUTCFullYear());
  return {
    time: (d.getUTCHours() << 11) | (d.getUTCMinutes() << 5) | Math.floor(d.getUTCSeconds() / 2),
    date: ((year - 1980) << 9) | ((d.getUTCMonth() + 1) << 5) | d.getUTCDate(),
  };
}

const MAX_U32 = 0xffffffff;

/** Build a ZIP (no compression, no ZIP64) from the given entries, in order. */
export function buildStoredZip(entries: ZipEntry[], modified: Date = new Date()): Uint8Array {
  if (entries.length >= 0xffff) throw new Error("Too many files for one archive");
  const encoder = new TextEncoder();
  const { time, date } = dosDateTime(modified);
  const seen = new Set<string>();

  const prepared = entries.map((entry) => {
    if (!entry.name || entry.name.startsWith("/") || entry.name.includes("..") || entry.name.includes("\\")) {
      throw new Error(`Unsafe archive path: ${entry.name}`);
    }
    if (seen.has(entry.name)) throw new Error(`Duplicate archive path: ${entry.name}`);
    seen.add(entry.name);
    const isDir = entry.name.endsWith("/");
    const data = isDir ? new Uint8Array(0) : entry.data ?? new Uint8Array(0);
    if (data.length > MAX_U32) throw new Error(`File too large for archive: ${entry.name}`);
    return { name: encoder.encode(entry.name), data, isDir, crc: isDir ? 0 : crc32(data) };
  });

  const localSize = prepared.reduce((n, e) => n + 30 + e.name.length + e.data.length, 0);
  const centralSize = prepared.reduce((n, e) => n + 46 + e.name.length, 0);
  if (localSize + centralSize + 22 > MAX_U32) throw new Error("Archive too large");

  const out = new Uint8Array(localSize + centralSize + 22);
  const view = new DataView(out.buffer);
  let pos = 0;
  const offsets: number[] = [];

  for (const e of prepared) {
    offsets.push(pos);
    view.setUint32(pos, 0x04034b50, true);
    view.setUint16(pos + 4, 20, true); // version needed
    view.setUint16(pos + 6, 0x0800, true); // UTF-8 names
    view.setUint16(pos + 8, 0, true); // stored
    view.setUint16(pos + 10, time, true);
    view.setUint16(pos + 12, date, true);
    view.setUint32(pos + 14, e.crc, true);
    view.setUint32(pos + 18, e.data.length, true);
    view.setUint32(pos + 22, e.data.length, true);
    view.setUint16(pos + 26, e.name.length, true);
    view.setUint16(pos + 28, 0, true);
    out.set(e.name, pos + 30);
    out.set(e.data, pos + 30 + e.name.length);
    pos += 30 + e.name.length + e.data.length;
  }

  const centralStart = pos;
  prepared.forEach((e, i) => {
    view.setUint32(pos, 0x02014b50, true);
    view.setUint16(pos + 4, 20, true); // made by
    view.setUint16(pos + 6, 20, true); // needed
    view.setUint16(pos + 8, 0x0800, true);
    view.setUint16(pos + 10, 0, true);
    view.setUint16(pos + 12, time, true);
    view.setUint16(pos + 14, date, true);
    view.setUint32(pos + 16, e.crc, true);
    view.setUint32(pos + 20, e.data.length, true);
    view.setUint32(pos + 24, e.data.length, true);
    view.setUint16(pos + 28, e.name.length, true);
    view.setUint16(pos + 30, 0, true); // extra
    view.setUint16(pos + 32, 0, true); // comment
    view.setUint16(pos + 34, 0, true); // disk
    view.setUint16(pos + 36, 0, true); // internal attrs
    view.setUint32(pos + 38, e.isDir ? 0x10 : 0, true); // external attrs
    view.setUint32(pos + 42, offsets[i], true);
    out.set(e.name, pos + 46);
    pos += 46 + e.name.length;
  });

  view.setUint32(pos, 0x06054b50, true);
  view.setUint16(pos + 4, 0, true);
  view.setUint16(pos + 6, 0, true);
  view.setUint16(pos + 8, prepared.length, true);
  view.setUint16(pos + 10, prepared.length, true);
  view.setUint32(pos + 12, pos - centralStart, true);
  view.setUint32(pos + 16, centralStart, true);
  view.setUint16(pos + 20, 0, true);
  return out;
}
