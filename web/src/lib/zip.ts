/** Puts several files into one zip, without making them smaller. Phones often block several downloads at once. No I/O. */
export interface Packed { name: string; data: Uint8Array<ArrayBuffer> }

const TABLE = Uint32Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
/** The check number that zip keeps for each file. */
export function crc32(d: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < d.length; i++) c = TABLE[(c ^ d[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** The parts of a zip in order, for a Blob, so nothing is copied. */
export function zip(files: Packed[], when = new Date()): Uint8Array<ArrayBuffer>[] {
  const time = (when.getHours() << 11) | (when.getMinutes() << 5) | (when.getSeconds() >> 1), day = ((when.getFullYear() - 1980) << 9) | ((when.getMonth() + 1) << 5) | when.getDate();
  const out: Uint8Array<ArrayBuffer>[] = [], list: Uint8Array<ArrayBuffer>[] = [];
  let at = 0;
  /** Numbers of 2 or 4 bytes, then text. */
  const record = (parts: [2 | 4, number][], text = new Uint8Array(0)) => {
    const size = parts.reduce((s, [b]) => s + b, 0), r = new Uint8Array(size + text.length), v = new DataView(r.buffer);
    let p = 0;
    for (const [b, x] of parts) { if (b === 2) v.setUint16(p, x, true); else v.setUint32(p, x, true); p += b; }
    r.set(text, size);
    return r;
  };
  for (const { name, data } of files) {
    const text = new TextEncoder().encode(name);
    // Version, names in UTF-8, stored as it is, time, day, check number, sizes, length of the name.
    const same: [2 | 4, number][] = [[2, 20], [2, 0x0800], [2, 0], [2, time], [2, day], [4, crc32(data)], [4, data.length], [4, data.length], [2, text.length], [2, 0]];
    const head = record([[4, 0x04034b50], ...same], text);
    list.push(record([[4, 0x02014b50], [2, 20], ...same, [2, 0], [2, 0], [2, 0], [4, 0], [4, at]], text));
    out.push(head, data);
    at += head.length + data.length;
  }
  const size = list.reduce((s, r) => s + r.length, 0);
  return [...out, ...list, record([[4, 0x06054b50], [2, 0], [2, 0], [2, files.length], [2, files.length], [4, size], [4, at], [2, 0]])];
}
