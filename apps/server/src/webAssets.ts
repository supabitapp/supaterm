import * as NodeZlib from "node:zlib";
import * as NodeStream from "@effect/platform-node/NodeStream";
import { decodeBuildManifest, loadBrotliSizes } from "@supaterm/shared/webAssets";
import * as ByteSize from "effect/ByteSize";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";
import { HttpPlatform, HttpServerRequest, HttpServerResponse, Mime } from "effect/http";
import { matchesConditionalHeaders, weakFileEtag } from "./httpConditional.ts";

export const loadWebAssets = Effect.fn("loadWebAssets")(function* (staticDir: string | undefined) {
  if (!staticDir) return { immutable: new Set<string>(), brotli: new Map<string, number>() };
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const immutable = fileSystem.readFileString(path.join(staticDir, ".vite", "manifest.json")).pipe(
    Effect.flatMap(decodeBuildManifest),
    Effect.map(
      (manifest) =>
        new Set(
          Object.values(manifest).flatMap((entry) => [
            entry.file,
            ...(entry.css ?? []),
            ...(entry.assets ?? []),
          ]),
        ),
    ),
    Effect.orElseSucceed(() => new Set<string>()),
  );
  return yield* Effect.all({ immutable, brotli: loadBrotliSizes(staticDir) }, { concurrency: 2 });
});

export type WebAssets = Effect.Success<ReturnType<typeof loadWebAssets>>;

const openStaticFile = Effect.fn("openStaticFile")(function* (filePath: string) {
  const fileSystem = yield* FileSystem.FileSystem;
  const pathInfo = yield* fileSystem.stat(filePath).pipe(Effect.orElseSucceed(() => null));
  if (pathInfo?.type !== "File") return null;
  const file = yield* fileSystem.open(filePath, { flag: "r" }).pipe(
    Effect.catchTags({
      PlatformError: (error) =>
        error.reason._tag === "NotFound" ? Effect.succeed(null) : Effect.fail(error),
    }),
  );
  // Electron asar can stat and read files even when opening a handle returns NotFound.
  // Refresh path metadata because the file may have been replaced since the first stat.
  const info = yield* file === null ? fileSystem.stat(filePath) : file.stat;
  return info.type === "File" ? { file, info } : null;
});

const streamStaticFile = (file: FileSystem.File, size: bigint) =>
  Stream.unfold(
    0n,
    Effect.fnUntraced(function* (offset: bigint) {
      if (offset >= size) return;
      const remaining = size - offset;
      const bytes = yield* file.readAlloc(Number(remaining < 65_536n ? remaining : 65_536n));
      if (Option.isNone(bytes)) return;
      return [bytes.value, offset + BigInt(bytes.value.byteLength)] as const;
    }),
  );

// The app can approve agents and start threads in one click, so no other site may frame it.
const SPA_FRAME_HEADERS = {
  "Content-Security-Policy": "frame-ancestors 'none'",
  "X-Frame-Options": "DENY",
};

function selectEncoding(
  header: string | undefined,
  supported: ReadonlySet<HttpPlatform.CompressionAlgorithm>,
) {
  if (!header) return "identity";
  const qualities = new Map<string, number>();
  for (const item of header.toLowerCase().split(",")) {
    const match = /^([^\s;]+)(?:\s*;\s*q=(0(?:\.\d{0,3})?|1(?:\.0{0,3})?))?$/.exec(item.trim());
    if (match?.[1]) qualities.set(match[1], Number(match[2] ?? 1));
  }
  const wildcard = qualities.get("*");
  let best: HttpPlatform.CompressionAlgorithm | "identity" | undefined;
  let quality = 0;
  for (const algorithm of ["br", "zstd", "gzip", "deflate", "identity"] as const) {
    if (algorithm !== "identity" && !supported.has(algorithm)) continue;
    const q = qualities.get(algorithm) ?? (algorithm === "identity" ? 0 : (wildcard ?? 0));
    if (q > quality) {
      best = algorithm;
      quality = q;
    }
  }
  return best ?? ((qualities.get("identity") ?? wildcard) === 0 ? undefined : "identity");
}

export const webAssetResponse = Effect.fn("webAssetResponse")(function* (
  assets: WebAssets,
  root: string,
  filePath: string,
  companion = false,
) {
  const request = yield* HttpServerRequest.HttpServerRequest;
  const path = yield* Path.Path;
  const fs = yield* FileSystem.FileSystem;
  const relativePath = path.relative(root, filePath).replaceAll("\\", "/");
  const originalSize = assets.brotli.get(relativePath);
  let storedPath = originalSize === undefined ? filePath : `${filePath}.br`;
  if (companion) {
    storedPath = yield* fs.realPath(storedPath);
    if (!storedPath.startsWith(root + path.sep)) return HttpServerResponse.empty({ status: 404 });
  }
  const opened = yield* openStaticFile(storedPath);
  if (!opened) return originalSize === undefined ? null : HttpServerResponse.empty({ status: 404 });
  const fileInfo = opened.info;
  const mimeType = Option.getOrElse(Mime.getType(filePath), () => "application/octet-stream");
  const isHtml = mimeType === "text/html";

  // A hash-like name is not enough: custom static files can use the same naming pattern.
  const immutable =
    !isHtml &&
    /^assets\/.+-[\w-]{8}\.[^/]+$/.test(relativePath) &&
    assets.immutable.has(relativePath);
  const cacheControl = immutable ? "public, max-age=31536000, immutable" : "no-cache";
  const validators = (info: FileSystem.File.Info) => {
    // Deployments can preserve HTML size and mtime while changing its bundle URLs.
    const modifiedAt = isHtml ? undefined : Option.getOrUndefined(info.mtime);
    return modifiedAt
      ? {
          ETag: weakFileEtag(info.size, modifiedAt.getTime()),
          "Last-Modified": modifiedAt.toUTCString(),
        }
      : {};
  };
  const headers: Record<string, string> = {
    "Cache-Control": cacheControl,
    ...(isHtml ? SPA_FRAME_HEADERS : {}),
    ...validators(fileInfo),
    ...(companion ? { "X-Content-Type-Options": "nosniff" } : {}),
  };
  const compression = (yield* HttpPlatform.HttpPlatform).compression;
  const encoding =
    originalSize === undefined
      ? "identity"
      : selectEncoding(request.headers["accept-encoding"], compression.algorithms);
  if (!encoding)
    return HttpServerResponse.empty({ status: 406, headers: { Vary: "Accept-Encoding" } });
  if (originalSize !== undefined) headers.Vary = "Accept-Encoding";
  const etag = headers.ETag;
  const lastModified = headers["Last-Modified"];

  // If-None-Match takes precedence over dates and uses weak comparison for
  // GET/HEAD, including when compression changes the transferred bytes.
  const unchanged = matchesConditionalHeaders({
    ifNoneMatch: request.headers["if-none-match"],
    ifModifiedSince: request.headers["if-modified-since"],
    etag,
    lastModified,
  });
  if (!isHtml && unchanged) {
    return HttpServerResponse.empty({
      status: 304,
      headers: { ...headers, Vary: "Accept-Encoding" },
    });
  }

  const contentType = isHtml ? "text/html; charset=utf-8" : mimeType;
  let length = Number(fileInfo.size);
  let stream = opened.file === null ? Stream.empty : streamStaticFile(opened.file, fileInfo.size);
  if (opened.file === null && request.method !== "HEAD") {
    const bytes = yield* fs.readFile(storedPath);
    const info = yield* fs.stat(storedPath);
    length = bytes.byteLength;
    Object.assign(headers, validators({ ...info, size: ByteSize.bytes(length) }));
    stream = Stream.make(bytes);
  }
  if (originalSize === undefined || encoding === "br") {
    if (encoding === "br") headers["Content-Encoding"] = "br";
    return HttpServerResponse.stream(stream, { headers, contentType, contentLength: length });
  }
  const decoded = NodeStream.pipeThroughSimple(stream, () =>
    NodeZlib.createBrotliDecompress({ chunkSize: 65536 }),
  );
  const response = HttpServerResponse.stream(decoded, {
    headers,
    contentType,
    contentLength: originalSize,
  });
  if (encoding === "identity") {
    return companion
      ? response
      : HttpServerResponse.setHeader(response, "content-encoding", "identity");
  }
  return yield* compression.compressResponse(response, encoding, {
    level: encoding === "zstd" ? 5 : 6,
  });
});
