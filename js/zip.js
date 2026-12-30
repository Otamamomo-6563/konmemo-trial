// バックアップ用の無圧縮 ZIP32。単巻、追加フィールド・コメント・後置のサイズ情報なし。
const LOCAL = 0x04034b50;
const CENTRAL = 0x02014b50;
const END = 0x06054b50;
const UTF8 = 0x0800;
const MAX_NAME = 255; // attachments/ と最大200文字のIDを収める
const MAX_SIZE = 0xffffffff;
const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

const table = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let i = 0; i < 8; i++) n = (n >>> 1) ^ (n & 1 ? 0xedb88320 : 0);
  return n;
});

const buffer = blob => blob.arrayBuffer();

// 写真や録音を丸ごとメモリに展開しない。
async function checksum(blob, readBytes = buffer) {
  let crc = 0xffffffff;
  const chunk = 1024 * 1024;
  for (let start = 0; start < blob.size; start += chunk) {
    const bytes = new Uint8Array(await readBytes(blob.slice(start, start + chunk)));
    for (let i = 0; i < bytes.length; i++) crc = (crc >>> 8) ^ table[(crc ^ bytes[i]) & 255];
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function check(ok) {
  if (!ok) throw new Error("ZIPが壊れているか、対応していない形式です");
}

function checkName(name, seen) {
  check(typeof name === "string" && !seen.has(name) && !/[\\:\x00-\x1f]/.test(name));
  check(name.split("/").every(part => part && part !== "." && part !== ".."));
}

function header(signature, size) {
  const view = new DataView(new ArrayBuffer(size));
  view.setUint32(0, signature, true);
  return view;
}

export async function makeZip(entries) {
  check(entries.length < 0xffff);
  const seen = new Set();
  const parts = [], directory = [];
  let offset = 0, dirSize = 0;
  for (const { name, data } of entries) {
    checkName(name, seen);
    seen.add(name);
    const path = encoder.encode(name);
    check(path.length <= MAX_NAME && decoder.decode(path) === name);
    const blob = data instanceof Blob ? data : new Blob([data]);
    const next = offset + 30 + path.length + blob.size;
    dirSize += 46 + path.length;
    if (next + dirSize + 22 >= MAX_SIZE) throw new Error("1つのZIPに収まりません");

    const local = header(LOCAL, 30);
    local.setUint16(4, 20, true);
    local.setUint16(6, UTF8, true);
    local.setUint16(12, 0x21, true); // ZIPの日付の下限 1980-01-01
    local.setUint32(14, await checksum(blob), true);
    local.setUint32(18, blob.size, true);
    local.setUint32(22, blob.size, true);
    local.setUint16(26, path.length, true);
    parts.push(local, path, blob);

    const central = header(CENTRAL, 46);
    central.setUint16(4, 20, true);
    new Uint8Array(central.buffer).set(new Uint8Array(local.buffer, 4), 6);
    central.setUint32(42, offset, true);
    directory.push(central, path);
    offset = next;
  }
  const end = header(END, 22);
  end.setUint16(8, entries.length, true);
  end.setUint16(10, entries.length, true);
  end.setUint32(12, dirSize, true);
  end.setUint32(16, offset, true);
  return new Blob([...parts, ...directory, end], { type: "application/zip" });
}

export async function readZip(file, readBytes = buffer) {
  check(file instanceof Blob && file.size >= 22 && file.size < MAX_SIZE);
  const read = async (at, size) => new DataView(await readBytes(file.slice(at, at + size)));
  const end = await read(file.size - 22, 22);
  check(end.getUint32(0, true) === END && end.getUint32(4, true) === 0 && end.getUint16(20, true) === 0);
  const count = end.getUint16(10, true);
  const size = end.getUint32(12, true);
  const start = end.getUint32(16, true);
  check(count < 0xffff && end.getUint16(8, true) === count && start + size + 22 === file.size);
  check(size >= count * 46 && size <= count * (46 + MAX_NAME));

  const dir = await read(start, size);
  const files = new Map();
  let pos = 0, offset = 0;
  for (let i = 0; i < count; i++) {
    check(pos + 46 <= size && dir.getUint32(pos, true) === CENTRAL);
    const flags = dir.getUint16(pos + 8, true);
    const crc = dir.getUint32(pos + 16, true);
    const length = dir.getUint32(pos + 20, true);
    const nameLength = dir.getUint16(pos + 28, true);
    check((flags === UTF8 || flags === 0) && dir.getUint16(pos + 10, true) === 0);
    check(length === dir.getUint32(pos + 24, true) && nameLength <= MAX_NAME);
    check(dir.getUint32(pos + 30, true) === 0 && dir.getUint16(pos + 34, true) === 0);
    check(pos + 46 + nameLength <= size && dir.getUint32(pos + 42, true) === offset);
    const name = decoder.decode(new Uint8Array(dir.buffer, pos + 46, nameLength));
    checkName(name, files);

    // 目録と各ファイルのヘッダを照合し、重なりや隙間も拒否する。
    const dataStart = offset + 30 + nameLength;
    check(dataStart + length <= start);
    const local = await read(offset, 30 + nameLength);
    check(local.getUint32(0, true) === LOCAL);
    for (let j = 0; j < 26; j++) check(local.getUint8(4 + j) === dir.getUint8(pos + 6 + j));
    for (let j = 0; j < nameLength; j++) check(local.getUint8(30 + j) === dir.getUint8(pos + 46 + j));
    const data = file.slice(dataStart, dataStart + length);
    check(await checksum(data, readBytes) === crc);
    files.set(name, data);
    offset = dataStart + length;
    pos += 46 + nameLength;
  }
  check(pos === size && offset === start);
  return files;
}
