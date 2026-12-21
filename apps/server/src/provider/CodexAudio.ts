import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";

export const codexAudioExtensions = new Set([".wav", ".mp3", ".m4a", ".ogg", ".webm"]);

const MPEG1_LAYER3_KBPS = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
const MPEG2_LAYER3_KBPS = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];
const MPEG1_RATES = [44100, 48000, 32000];

function frameAt(bytes: Uint8Array, at: number) {
  const [sync, flags, info] = [bytes[at], bytes[at + 1], bytes[at + 2]];
  if (sync !== 0xff || flags === undefined || info === undefined || (flags & 0xe0) !== 0xe0)
    return undefined;
  const version = (flags >> 3) & 3;
  if (version === 1 || ((flags >> 1) & 3) !== 1) return undefined;
  const mpeg1 = version === 3;
  const kbps = (mpeg1 ? MPEG1_LAYER3_KBPS : MPEG2_LAYER3_KBPS)[info >> 4];
  const base = MPEG1_RATES[(info >> 2) & 3];
  if (!kbps || base === undefined) return undefined;
  const rate = mpeg1 ? base : version === 2 ? base / 2 : base / 4;
  const samples = mpeg1 ? 1152 : 576;
  return {
    length: Math.floor(((samples / 8) * kbps * 1000) / rate) + ((info >> 1) & 1),
    seconds: samples / rate,
  };
}

function startsWithMp3Frame(bytes: Uint8Array) {
  const frame = frameAt(bytes, 0);
  return frame !== undefined && frame.length <= bytes.length;
}

function mp3Duration() {
  let carry = new Uint8Array(0);
  let skip = 0;
  let started = false;
  let seconds = 0;
  return {
    push(chunk: Uint8Array) {
      let bytes = new Uint8Array(carry.length + chunk.length);
      bytes.set(carry);
      bytes.set(chunk, carry.length);
      if (!started) {
        if (bytes.length < 10) {
          carry = bytes;
          return;
        }
        started = true;
        // An ID3v2 tag holds metadata, not audio; its size is four 7-bit bytes.
        if (bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33)
          skip = 10 + ((bytes[6]! << 21) | (bytes[7]! << 14) | (bytes[8]! << 7) | bytes[9]!);
      }
      const skipped = Math.min(skip, bytes.length);
      skip -= skipped;
      bytes = bytes.subarray(skipped);
      let at = 0;
      while (at + 4 <= bytes.length) {
        const frame = frameAt(bytes, at);
        if (!frame) {
          at++;
          continue;
        }
        if (at + frame.length > bytes.length) break;
        seconds += frame.seconds;
        at += frame.length;
      }
      carry = bytes.slice(at);
    },
    get seconds() {
      return seconds;
    },
  };
}

function isOggAudio(bytes: Buffer) {
  if (bytes.length < 28 || bytes.toString("latin1", 0, 6) !== "OggS\x00\x02") return false;
  const packet = 27 + bytes[26]!;
  if (packet === 27 || bytes[27]! < 8) return false;
  let end = packet;
  for (let i = 27; i < packet; i++) end += bytes[i]!;
  if (
    end + 27 > bytes.length ||
    bytes.toString("latin1", end, end + 4) !== "OggS" ||
    (bytes[end + 5]! & 2) !== 0
  )
    return false;
  const signature = bytes.toString("latin1", packet, packet + 8);
  return (
    signature === "OpusHead" ||
    signature.startsWith("\x01vorbis") ||
    signature.startsWith("\x7fFLAC") ||
    signature === "Speex   "
  );
}

const isAudioMp4 = Effect.fn("CodexAudio.isAudioMp4")(function* (
  file: FileSystem.File,
  size: number,
) {
  let at = 0;
  let audio = false;
  let movieEnd: number | undefined;
  let windowStart = 0;
  let chunk = Buffer.alloc(0);
  for (let boxes = 0; at < (movieEnd ?? size) && boxes < 48; boxes++) {
    if (at + 20 > windowStart + chunk.length) {
      const header = yield* file.readAlloc(4096, { position: BigInt(at) });
      if (Option.isNone(header) || header.value.length < 8) return false;
      chunk = Buffer.from(header.value);
      windowStart = at;
    }
    const bytes = chunk.subarray(at - windowStart);
    const length = bytes.readUInt32BE(0);
    const type = bytes.toString("latin1", 4, 8);
    if (length < 8 || at + length > (movieEnd ?? size) || (at === 0 && type !== "ftyp"))
      return false;
    if (type === "moov") {
      if (movieEnd !== undefined) return false;
      movieEnd = at + length;
    }
    if (movieEnd !== undefined && type === "hdlr") {
      if (length < 20 || bytes.length < 20) return false;
      const handler = bytes.toString("latin1", 16, 20);
      if (handler === "vide") return false;
      if (handler === "soun") audio = true;
    }
    at += type === "moov" || type === "trak" || type === "mdia" ? 8 : length;
  }
  return at === movieEnd && audio;
});

const WEBM_ELEMENT = {
  ebml: 0x1a45dfa3,
  segment: 0x18538067,
  tracks: 0x1654ae6b,
  trackEntry: 0xae,
  trackType: 0x83,
} as const;
const WEBM_AUDIO_TRACK = 2;

function webmElement(bytes: Buffer, at: number) {
  const idLength = Math.clz32(bytes[at] ?? 0) - 23;
  const sizeAt = at + idLength;
  const sizeLength = Math.clz32(bytes[sizeAt] ?? 0) - 23;
  const start = sizeAt + sizeLength;
  if (idLength > 4 || sizeLength > 8 || start > bytes.length) return;
  let size = bytes[sizeAt]! & (0xff >> sizeLength);
  for (let i = sizeAt + 1; i < start; i++) size = size * 256 + bytes[i]!;
  const end = size === 2 ** (7 * sizeLength) - 1 ? Infinity : start + size;
  return { id: bytes.readUIntBE(at, idLength), start, end };
}

function isAudioWebm(bytes: Buffer) {
  const header = webmElement(bytes, 0);
  if (
    header?.id !== WEBM_ELEMENT.ebml ||
    !bytes.subarray(header.start, header.end).includes("webm")
  )
    return false;
  const segment = webmElement(bytes, header.end);
  if (segment?.id !== WEBM_ELEMENT.segment) return false;
  let at = segment.start;
  while (at < segment.end) {
    const element = webmElement(bytes, at);
    if (!element || element.end > bytes.length || element.end > segment.end) return false;
    at = element.end;
    if (element.id !== WEBM_ELEMENT.tracks) continue;
    let audio = false;
    for (let pos = element.start; pos < element.end;) {
      const field = webmElement(bytes, pos);
      if (!field || field.end > element.end) return false;
      pos = field.id === WEBM_ELEMENT.trackEntry ? field.start : field.end;
      if (field.id === WEBM_ELEMENT.trackType) {
        const width = field.end - field.start;
        if (width < 1 || width > 4 || bytes.readUIntBE(field.start, width) !== WEBM_AUDIO_TRACK)
          return false;
        audio = true;
      }
    }
    return audio;
  }
  return false;
}

// Codex budgets a turn's audio as 24 kHz PCM16 after decoding, not as bytes on disk.
export const codexDecodedAudioBudget = 64 * 1024 * 1024;
const mp3ChunkBytes = 64 * 1024;

function mp3AudioStart(bytes: Uint8Array) {
  if (bytes.length < 10 || bytes[0] !== 0x49 || bytes[1] !== 0x44 || bytes[2] !== 0x33) return 0;
  // ID3 artwork can be much larger than the first audio frame.
  const tagSize = (bytes[6]! << 21) | (bytes[7]! << 14) | (bytes[8]! << 7) | bytes[9]!;
  const footerSize = bytes[3] === 4 && (bytes[5]! & 0x10) !== 0 ? 10 : 0;
  return 10 + tagSize + footerSize;
}

function decodedPcm16Bytes(seconds: number) {
  // Subtract a tiny epsilon so accumulated float rounding across thousands of MP3 frames does
  // not bump an exact sample count up by one sample.
  return Math.ceil(seconds * 24_000 - 1e-3) * 2;
}

const mp3DecodedAudioBytes = Effect.fn("CodexAudio.mp3DecodedAudioBytes")(function* (
  file: FileSystem.File,
  size: number,
) {
  const duration = mp3Duration();
  for (let at = 0; at < size;) {
    const chunk = yield* file.readAlloc(Math.min(mp3ChunkBytes, size - at), {
      position: BigInt(at),
    });
    if (Option.isNone(chunk) || chunk.value.length === 0) break;
    if (at === 0) {
      const start = mp3AudioStart(chunk.value);
      if (start >= size) return size;
      if (start >= chunk.value.length) {
        at = start;
        continue;
      }
      duration.push(chunk.value.subarray(start));
    } else {
      duration.push(chunk.value);
    }
    at += chunk.value.length;
    if (duration.seconds > 0) {
      const decoded = decodedPcm16Bytes(duration.seconds);
      if (decoded > codexDecodedAudioBudget) return decoded;
    }
  }
  return duration.seconds > 0 ? decodedPcm16Bytes(duration.seconds) : size;
});

// Estimates a WAV or MP3's decoded 24 kHz PCM16 size. Other formats count their size on
// disk, which underestimates compressed audio.
export const codexDecodedAudioBytes = Effect.fn("CodexAudio.codexDecodedAudioBytes")(function* (
  file: FileSystem.File,
  extension: string,
  size: number,
) {
  if (extension === ".mp3") return yield* mp3DecodedAudioBytes(file, size);
  if (extension !== ".wav") return size;
  let byteRate = 0;
  for (let at = 12, chunks = 0; at + 8 <= size && chunks < 64; chunks++) {
    const header = yield* file.readAlloc(24, { position: BigInt(at) });
    if (Option.isNone(header) || header.value.length < 8) return size;
    const bytes = Buffer.from(header.value);
    const id = bytes.toString("latin1", 0, 4);
    const length = bytes.readUInt32LE(4);
    if (id === "fmt " && bytes.length >= 20) byteRate = bytes.readUInt32LE(16);
    if (id === "data") {
      if (byteRate === 0) return size;
      // Streaming encoders can leave the data length unknown.
      const data = length === 0 || at + 8 + length > size ? size - at - 8 : length;
      return Math.ceil((data * 24_000) / byteRate) * 2;
    }
    // RIFF pads odd-sized chunks to an even length.
    at += 8 + length + (length % 2);
  }
  return size;
});

export const isCodexAudio = Effect.fn("CodexAudio.isCodexAudio")(function* (
  file: FileSystem.File,
  extension: string,
  size: number,
) {
  if (extension === ".m4a") return yield* isAudioMp4(file, size);
  const header = yield* file.readAlloc(extension === ".webm" ? 64 * 1024 : 2048);
  if (Option.isNone(header) || header.value.length < 12) return false;
  const bytes = Buffer.from(header.value);
  switch (extension) {
    case ".wav": {
      if (
        size <= 44 ||
        bytes.toString("latin1", 0, 4) !== "RIFF" ||
        bytes.toString("latin1", 8, 12) !== "WAVE"
      )
        return false;
      const length = bytes.readUInt32LE(4);
      return length === 0xffffffff || length + 8 <= size;
    }
    case ".mp3": {
      const start = mp3AudioStart(bytes);
      if (start === 0) return startsWithMp3Frame(bytes);
      if (start >= size) return false;
      const frame = yield* file.readAlloc(2048, { position: BigInt(start) });
      return Option.isSome(frame) && startsWithMp3Frame(frame.value);
    }
    case ".ogg":
      return isOggAudio(bytes);
    case ".webm":
      return isAudioWebm(bytes);
    default:
      return false;
  }
});
