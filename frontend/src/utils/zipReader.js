/**
 * Reads single files out of a large zip on this computer without loading all of it.
 * Zips over 4 GB (zip64) and protected ones are not supported.
 */
const view = async (file, start, end) => new DataView(await file.slice(start, end).arrayBuffer());

export const readZipList = async (file) => {
  const tailStart = Math.max(0, file.size - 65557);
  const tail = await view(file, tailStart, file.size);
  let at = tail.byteLength - 22;
  while (at >= 0 && tail.getUint32(at, true) !== 0x06054b50) at -= 1;
  if (at < 0) throw new Error('This is not a zip file, or it did not download completely.');
  const count = tail.getUint16(at + 10, true);
  const size = tail.getUint32(at + 12, true);
  const start = tail.getUint32(at + 16, true);
  if (count === 0xffff || start === 0xffffffff) throw new Error('This zip is too large to read here.');

  const list = await view(file, start, start + size);
  const decoder = new TextDecoder();
  const entries = [];
  for (let i = 0, pos = 0; i < count; i += 1) {
    if (pos + 46 > list.byteLength || list.getUint32(pos, true) !== 0x02014b50) throw new Error('This zip file is damaged.');
    const nameLength = list.getUint16(pos + 28, true);
    entries.push({
      name: decoder.decode(new Uint8Array(list.buffer, pos + 46, nameLength)),
      method: list.getUint16(pos + 10, true),
      packed: list.getUint32(pos + 20, true),
      bytes: list.getUint32(pos + 24, true),
      offset: list.getUint32(pos + 42, true)
    });
    pos += 46 + nameLength + list.getUint16(pos + 30, true) + list.getUint16(pos + 32, true);
  }
  return entries;
};

export const readZipEntry = async (file, entry) => {
  const header = await view(file, entry.offset, entry.offset + 30);
  if (header.byteLength < 30 || header.getUint32(0, true) !== 0x04034b50) throw new Error('This zip file is damaged.');
  const start = entry.offset + 30 + header.getUint16(26, true) + header.getUint16(28, true);
  const packed = file.slice(start, start + entry.packed);
  if (entry.method !== 0 && entry.method !== 8) throw new Error('This zip file uses an unknown format.');
  const blob = entry.method === 0
    ? packed
    : await new Response(packed.stream().pipeThrough(new DecompressionStream('deflate-raw'))).blob();
  if (blob.size !== entry.bytes) throw new Error('This zip file is damaged.');
  return blob;
};
