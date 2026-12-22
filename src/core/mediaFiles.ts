import type { EventBus, ScriptionEvents } from "./eventBus";

export const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024;

export const IMAGE_EXTENSIONS = new Set([
  "png",
  "jpg",
  "jpeg",
  "gif",
  "webp",
  "svg",
  "bmp",
  "ico",
  "avif",
]);

export const PDF_EXTENSIONS = new Set(["pdf"]);

const MIME_BY_EXTENSION: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
  bmp: "image/bmp",
  ico: "image/x-icon",
  avif: "image/avif",
  pdf: "application/pdf",
};

const EXTENSION_BY_MIME: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/svg+xml": "svg",
  "image/bmp": "bmp",
  "image/x-icon": "ico",
  "image/vnd.microsoft.icon": "ico",
  "image/avif": "avif",
  "application/pdf": "pdf",
};

export type FileViewType = "markdown" | "image" | "pdf";

export interface MediaBlobEntry {
  blobUrl: string;
  byteLength: number;
  mimeType: string;
}

export function getFileExtension(pathOrName: string): string {
  const base = pathOrName.replace(/\\/g, "/").split("/").pop() ?? "";
  const dotIdx = base.lastIndexOf(".");
  if (dotIdx <= 0 || dotIdx === base.length - 1) return "";
  return base.slice(dotIdx + 1).toLowerCase();
}

export function isImageFile(pathOrName: string): boolean {
  return IMAGE_EXTENSIONS.has(getFileExtension(pathOrName));
}

export function isPdfFile(pathOrName: string): boolean {
  return PDF_EXTENSIONS.has(getFileExtension(pathOrName));
}

export function isSupportedAttachmentFile(pathOrName: string): boolean {
  return isImageFile(pathOrName) || isPdfFile(pathOrName);
}

export function resolveFileViewType(relativePath: string): FileViewType {
  if (isImageFile(relativePath)) return "image";
  if (isPdfFile(relativePath)) return "pdf";
  return "markdown";
}

export function mimeTypeFromRelativePath(relativePath: string): string {
  const ext = getFileExtension(relativePath);
  return MIME_BY_EXTENSION[ext] ?? "application/octet-stream";
}

export function extensionFromMimeType(mimeType: string): string | null {
  const normalized = mimeType.split(";")[0]?.trim().toLowerCase() ?? "";
  return EXTENSION_BY_MIME[normalized] ?? null;
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function formatAttachmentTimestamp(now: Date): string {
  return `${now.getFullYear()}${pad2(now.getMonth() + 1)}${pad2(now.getDate())}-${pad2(now.getHours())}${pad2(now.getMinutes())}${pad2(now.getSeconds())}`;
}

export function buildClipboardAttachmentName(
  file: { name?: string; type?: string },
  now: Date = new Date(),
): string | null {
  const rawName = (file.name ?? "").trim();
  const lowerName = rawName.toLowerCase();
  const isGenericPasteName =
    lowerName === "" ||
    lowerName === "blob" ||
    /^image\.(png|jpg|jpeg|webp|gif|bmp)$/i.test(lowerName);

  if (!isGenericPasteName && isSupportedAttachmentFile(rawName)) {
    return rawName;
  }

  const extFromName = getFileExtension(rawName);
  const ext =
    (extFromName && isSupportedAttachmentFile(`a.${extFromName}`)
      ? extFromName
      : null) ?? extensionFromMimeType(file.type ?? "");

  if (!ext) return null;
  const prefix = ext === "pdf" ? "pasted-document" : "pasted-image";
  return `${prefix}-${formatAttachmentTimestamp(now)}.${ext}`;
}

function encodeMarkdownPathSegment(segment: string): string {
  return encodeURIComponent(segment)
    .replace(/\(/g, "%28")
    .replace(/\)/g, "%29");
}

/**
 * Computes a relative POSIX href from `noteRelativePath` to `attachmentRelativePath`,
 * encoding spaces and parentheses so Markdown link parsers keep the full URL intact.
 */
export function computeRelativeAttachmentHref(
  noteRelativePath: string,
  attachmentRelativePath: string,
): string {
  const noteParts = noteRelativePath.replace(/\\/g, "/").split("/").filter(Boolean);
  noteParts.pop(); // drop note filename
  const targetParts = attachmentRelativePath.replace(/\\/g, "/").split("/").filter(Boolean);

  let common = 0;
  while (
    common < noteParts.length &&
    common < targetParts.length &&
    noteParts[common] === targetParts[common]
  ) {
    common += 1;
  }

  const upCount = noteParts.length - common;
  const relSegments: string[] = [];
  for (let i = 0; i < upCount; i += 1) {
    relSegments.push("..");
  }
  for (let i = common; i < targetParts.length; i += 1) {
    relSegments.push(encodeMarkdownPathSegment(targetParts[i]));
  }

  return relSegments.join("/");
}

function defaultAttachmentLabel(attachmentRelativePath: string): string {
  const base = attachmentRelativePath.replace(/\\/g, "/").split("/").pop() ?? attachmentRelativePath;
  if (isImageFile(base)) {
    const dot = base.lastIndexOf(".");
    return dot > 0 ? base.slice(0, dot) : base;
  }
  return base;
}

export function formatAttachmentMarkdown(
  noteRelativePath: string,
  attachmentRelativePath: string,
  displayName?: string,
): string {
  const href = computeRelativeAttachmentHref(noteRelativePath, attachmentRelativePath);
  if (isImageFile(attachmentRelativePath)) {
    const cleanAlt = (displayName ?? "")
      .replace(/[\r\n]+/g, " ")
      .replace(/[\[\]]/g, "")
      .trim();
    return `![${cleanAlt}](${href})`;
  }
  const label = (displayName ?? defaultAttachmentLabel(attachmentRelativePath))
    .replace(/[\r\n]+/g, " ")
    .replace(/[\[\]]/g, "")
    .trim();
  return `[${label || attachmentRelativePath}](${href})`;
}

export function formatByteSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "0 B";
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  const mb = kb / 1024;
  return `${mb.toFixed(2)} MB`;
}

export interface MediaCacheBackend {
  readBinaryFile(relativePath: string): Promise<ArrayBuffer>;
}

/**
 * Bounded LRU cache for vault-local binary files converted to `blob:` URLs.
 * Always revokes evicted or invalidated object URLs so memory stays flat.
 */
export class VaultMediaCache {
  private readonly backend: MediaCacheBackend;
  private readonly maxEntries: number;
  private readonly cache = new Map<string, MediaBlobEntry>();
  private readonly inFlight = new Map<string, Promise<MediaBlobEntry>>();
  private generation = 0;

  constructor(backend: MediaCacheBackend, maxEntries = 48) {
    this.backend = backend;
    this.maxEntries = Math.max(4, maxEntries);
  }

  peek(relativePath: string): MediaBlobEntry | undefined {
    const existing = this.cache.get(relativePath);
    if (!existing) return undefined;
    // Refresh LRU recency
    this.cache.delete(relativePath);
    this.cache.set(relativePath, existing);
    return existing;
  }

  async getBlobEntry(relativePath: string): Promise<MediaBlobEntry> {
    const cached = this.peek(relativePath);
    if (cached) return cached;

    const pending = this.inFlight.get(relativePath);
    if (pending) return pending;

    const loadGeneration = this.generation;
    const promise = this.backend
      .readBinaryFile(relativePath)
      .then((buffer) => {
        const mimeType = mimeTypeFromRelativePath(relativePath);
        const blob = new Blob([buffer], { type: mimeType });
        const blobUrl = URL.createObjectURL(blob);
        const entry: MediaBlobEntry = {
          blobUrl,
          byteLength: buffer.byteLength,
          mimeType,
        };

        if (this.generation !== loadGeneration) {
          URL.revokeObjectURL(blobUrl);
          return entry;
        }

        const prev = this.cache.get(relativePath);
        if (prev) {
          URL.revokeObjectURL(prev.blobUrl);
          this.cache.delete(relativePath);
        }
        this.cache.set(relativePath, entry);
        this.evictOverflow();
        return entry;
      })
      .finally(() => {
        if (this.inFlight.get(relativePath) === promise) {
          this.inFlight.delete(relativePath);
        }
      });

    this.inFlight.set(relativePath, promise);
    return promise;
  }

  async readBinaryBytes(relativePath: string): Promise<Uint8Array> {
    const buffer = await this.backend.readBinaryFile(relativePath);
    return new Uint8Array(buffer);
  }

  invalidate(relativePath: string): void {
    const existing = this.cache.get(relativePath);
    if (existing) {
      URL.revokeObjectURL(existing.blobUrl);
      this.cache.delete(relativePath);
    }
    this.inFlight.delete(relativePath);
  }

  invalidatePrefix(prefix: string): void {
    const normalized = prefix.replace(/\/+$/, "");
    const folderPrefix = `${normalized}/`;
    for (const [key, entry] of Array.from(this.cache.entries())) {
      if (key === normalized || key.startsWith(folderPrefix)) {
        URL.revokeObjectURL(entry.blobUrl);
        this.cache.delete(key);
      }
    }
    for (const key of Array.from(this.inFlight.keys())) {
      if (key === normalized || key.startsWith(folderPrefix)) {
        this.inFlight.delete(key);
      }
    }
  }

  clear(): void {
    this.generation += 1;
    for (const entry of this.cache.values()) {
      URL.revokeObjectURL(entry.blobUrl);
    }
    this.cache.clear();
    this.inFlight.clear();
  }

  size(): number {
    return this.cache.size;
  }

  connect(eventBus: EventBus<ScriptionEvents>): () => void {
    const unsubs = [
      eventBus.on("file:deleted", ({ relativePath }) => {
        this.invalidatePrefix(relativePath);
      }),
      eventBus.on("file:moved", ({ fromPath, toPath }) => {
        this.invalidatePrefix(fromPath);
        this.invalidatePrefix(toPath);
      }),
      eventBus.on("vault:opened", () => {
        this.clear();
      }),
      eventBus.on("vault:closed", () => {
        this.clear();
      }),
    ];
    return () => {
      for (const unsub of unsubs) {
        unsub();
      }
    };
  }

  private evictOverflow(): void {
    while (this.cache.size > this.maxEntries) {
      const oldestKey = this.cache.keys().next().value;
      if (oldestKey === undefined) break;
      const oldest = this.cache.get(oldestKey);
      if (oldest) {
        URL.revokeObjectURL(oldest.blobUrl);
      }
      this.cache.delete(oldestKey);
    }
  }
}
