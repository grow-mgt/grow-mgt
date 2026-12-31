// いくつかのファイルを、1つのZIPにまとめる（PDFはもともと圧縮されているので、縮めずにそのまま入れる）
const TABLE = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = (b) => { let c = 0xFFFFFFFF; for (let i = 0; i < b.length; i++) c = TABLE[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };

/** files：[{ name: 'フォルダ/名前.pdf', data: Uint8Array }] → ZIPの Blob */
export function makeZip(files) {
  const enc = new TextEncoder(), parts = [], dir = [];
  const d = new Date(), time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), date = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  let at = 0;
  for (const f of files) {
    const name = enc.encode(f.name), crc = crc32(f.data), n = f.data.length;
    const head = (sig, central) => {
      const v = new DataView(new ArrayBuffer(central ? 46 : 30)); let p = 0;
      const u2 = (x) => { v.setUint16(p, x, true); p += 2; }, u4 = (x) => { v.setUint32(p, x, true); p += 4; };
      u4(sig); if (central) u2(20);
      u2(20); u2(0x0800); u2(0); u2(time); u2(date); u4(crc); u4(n); u4(n); u2(name.length); u2(0); // 0x0800：名前はUTF-8
      if (central) { u2(0); u2(0); u2(0); u4(0); u4(at); }
      return new Uint8Array(v.buffer);
    };
    dir.push(head(0x02014b50, true), name);
    parts.push(head(0x04034b50, false), name, f.data);
    at += 30 + name.length + n;
  }
  const size = dir.reduce((a, b) => a + b.length, 0), e = new DataView(new ArrayBuffer(22));
  e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true); e.setUint32(12, size, true); e.setUint32(16, at, true);
  return new Blob([...parts, ...dir, new Uint8Array(e.buffer)], { type: 'application/zip' });
}
