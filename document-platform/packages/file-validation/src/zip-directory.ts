import { inflateRawSync } from 'node:zlib';

const LOCAL_FILE = 0x04034b50;
const DIRECTORY_ENTRY = 0x02014b50;
const DIRECTORY_END = 0x06054b50;

export interface ZipEntry {
  name: string;
  compressedSize: number;
  uncompressedSize: number;
  dataOffset: number;
  compression: number;
}

export function isZipArchive(buffer: Buffer): boolean {
  return buffer.length >= 4 && [LOCAL_FILE, DIRECTORY_END].includes(buffer.readUInt32LE(0));
}

export function zipEntries(buffer: Buffer, maxEntries = 5_000): ZipEntry[] | null {
  let end = buffer.length - 22;
  const firstPossibleEnd = Math.max(0, end - 65_535);
  while (end >= firstPossibleEnd &&
    (buffer.readUInt32LE(end) !== DIRECTORY_END || end + 22 + buffer.readUInt16LE(end + 20) !== buffer.length)) {
    end--;
  }
  if (end < firstPossibleEnd || buffer.readUInt32LE(end + 4) !== 0) return null;
  const count = buffer.readUInt16LE(end + 10);
  if (count > maxEntries || count !== buffer.readUInt16LE(end + 8)) return null;
  const directoryStart = buffer.readUInt32LE(end + 16);
  if (directoryStart + buffer.readUInt32LE(end + 12) !== end) return null;

  const entries: ZipEntry[] = [];
  const names = new Set<string>();
  const offsets = new Set<number>();
  let offset = directoryStart;
  for (let index = 0; index < count; index++) {
    if (offset + 46 > end || buffer.readUInt32LE(offset) !== DIRECTORY_ENTRY) return null;
    const flags = buffer.readUInt16LE(offset + 8);
    const compression = buffer.readUInt16LE(offset + 10);
    const compressedSize = buffer.readUInt32LE(offset + 20);
    const uncompressedSize = buffer.readUInt32LE(offset + 24);
    const nameLength = buffer.readUInt16LE(offset + 28);
    const next = offset + 46 + nameLength + buffer.readUInt16LE(offset + 30) + buffer.readUInt16LE(offset + 32);
    const local = buffer.readUInt32LE(offset + 42);
    if (next > end || local + 30 > directoryStart || buffer.readUInt32LE(local) !== LOCAL_FILE ||
        (flags & 1) || ![0, 8].includes(compression) || buffer.readUInt16LE(offset + 34) !== 0) return null;
    if (flags !== buffer.readUInt16LE(local + 6) || compression !== buffer.readUInt16LE(local + 8)) return null;
    if (!(flags & 8) && (compressedSize !== buffer.readUInt32LE(local + 18) ||
        uncompressedSize !== buffer.readUInt32LE(local + 22))) return null;
    const localNameLength = buffer.readUInt16LE(local + 26);
    const dataOffset = local + 30 + localNameLength + buffer.readUInt16LE(local + 28);
    const centralName = buffer.subarray(offset + 46, offset + 46 + nameLength);
    if (dataOffset + compressedSize > directoryStart ||
        !centralName.equals(buffer.subarray(local + 30, local + 30 + localNameLength))) return null;
    const name = centralName.toString('utf8');
    const canonical = name.toLowerCase().replace(/\\/g, '/');
    if (!name || names.has(canonical) || offsets.has(local)) return null;
    names.add(canonical);
    offsets.add(local);
    entries.push({ name, compressedSize, uncompressedSize, dataOffset, compression });
    offset = next;
  }
  return offset === end ? entries : null;
}

export function officeContentTypes(buffer: Buffer, entry: ZipEntry): string {
  const limit = 1024 * 1024;
  if (entry.uncompressedSize > limit || entry.compressedSize > limit) throw new Error('Content types too large.');
  const bytes = buffer.subarray(entry.dataOffset, entry.dataOffset + entry.compressedSize);
  const xml = entry.compression === 0 ? bytes : inflateRawSync(bytes, { maxOutputLength: limit });
  if (xml.length !== entry.uncompressedSize) throw new Error('Invalid content types entry.');
  return xml.toString('utf8');
}

export function zipEntrySizeMatches(buffer: Buffer, entry: ZipEntry): boolean {
  if (entry.compression === 0) return entry.compressedSize === entry.uncompressedSize;
  const compressed = buffer.subarray(entry.dataOffset, entry.dataOffset + entry.compressedSize);
  try {
    return inflateRawSync(compressed, { maxOutputLength: entry.uncompressedSize + 1 }).length === entry.uncompressedSize;
  } catch {
    return false;
  }
}
