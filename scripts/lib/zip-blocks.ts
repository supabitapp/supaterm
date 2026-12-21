import * as NodeZlib from "node:zlib";

const END_RECORD = 0x06054b50;
const CENTRAL_RECORD = 0x02014b50;
const DEFLATE = 8;
const DATA_DESCRIPTOR_FLAG = 0x8;

/** Deflates each block on its own, so equal blocks give equal bytes wherever the output lands. */
function deflateBlocks(data: Buffer, blockBytes: number): Buffer {
  const blocks: Buffer[] = [];
  for (let start = 0; start < data.length; start += blockBytes) {
    const last = start + blockBytes >= data.length;
    blocks.push(
      NodeZlib.deflateRawSync(data.subarray(start, start + blockBytes), {
        level: 9,
        memLevel: 9,
        finishFlush: last ? NodeZlib.constants.Z_FINISH : NodeZlib.constants.Z_FULL_FLUSH,
      }),
    );
  }
  return Buffer.concat(blocks);
}

/** Recompresses one entry in independent blocks. Every other entry keeps its compressed bytes. */
export function compressZipEntryInBlocks(
  zip: Buffer,
  isTarget: (name: string) => boolean,
  blockBytes: number,
): Buffer {
  const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (end === -1 || zip.readUInt32LE(end) !== END_RECORD) throw new Error("Not a ZIP file.");
  const centralStart = zip.readUInt32LE(end + 16);
  if (centralStart === 0xffffffff) throw new Error("ZIP64 archives are not supported.");

  const records: Array<{ start: number; name: string; localStart: number }> = [];
  for (let start = centralStart; start < end;) {
    if (zip.readUInt32LE(start) !== CENTRAL_RECORD) throw new Error("Invalid ZIP directory.");
    const nameLength = zip.readUInt16LE(start + 28);
    records.push({
      start,
      name: zip.toString("utf8", start + 46, start + 46 + nameLength),
      localStart: zip.readUInt32LE(start + 42),
    });
    start += 46 + nameLength + zip.readUInt16LE(start + 30) + zip.readUInt16LE(start + 32);
  }
  const targets = records.filter(({ name }) => isTarget(name));
  const [target] = targets;
  if (target === undefined || targets.length > 1) {
    throw new Error(`Expected one matching ZIP entry, found ${String(targets.length)}.`);
  }
  const flags = zip.readUInt16LE(target.start + 8);
  if (zip.readUInt16LE(target.start + 10) !== DEFLATE || (flags & DATA_DESCRIPTOR_FLAG) !== 0) {
    throw new Error(`Unsupported ZIP encoding for ${target.name}.`);
  }

  const { localStart } = target;
  const dataStart =
    localStart + 30 + zip.readUInt16LE(localStart + 26) + zip.readUInt16LE(localStart + 28);
  const dataEnd = dataStart + zip.readUInt32LE(target.start + 20);
  const data = deflateBlocks(NodeZlib.inflateRawSync(zip.subarray(dataStart, dataEnd)), blockBytes);
  const growth = data.length - (dataEnd - dataStart);

  const head = Buffer.from(zip.subarray(0, dataStart));
  head.writeUInt32LE(data.length, localStart + 18);
  const tail = Buffer.from(zip.subarray(centralStart));
  tail.writeUInt32LE(data.length, target.start - centralStart + 20);
  for (const record of records) {
    if (record.localStart > localStart) {
      tail.writeUInt32LE(record.localStart + growth, record.start - centralStart + 42);
    }
  }
  tail.writeUInt32LE(centralStart + growth, end - centralStart + 16);
  return Buffer.concat([head, data, zip.subarray(dataEnd, centralStart), tail]);
}
