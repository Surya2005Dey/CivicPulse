import { createHash } from "node:crypto";
import { and, eq, gte, isNull, sum } from "drizzle-orm";
import { MAX_IMAGE_BYTES, MAX_STORED_MEDIA_BYTES, MAX_UPLOADS_PER_DAY, MAX_VIDEO_BYTES } from "./constants";
import { db } from "./db";
import { ServiceError } from "./errors";
import { withinLimit } from "./limits";
import { media } from "./schema";

/** Looks at the first bytes, because the browser-supplied type can be faked. */
export function detectType(bytes: Buffer): string | null {
  if (bytes.length < 12) return null;
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP") return "image/webp";
  if (bytes.toString("ascii", 4, 8) === "ftyp") {
    // HEIC and AVIF photos share this header, so check the brand as well.
    return /^(isom|iso[2-9]|mp4[12]|avc1|M4V |MSNV|3gp|qt  )/.test(bytes.toString("ascii", 8, 12)) ? "video/mp4" : null;
  }
  if (bytes.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]))) return "video/webm";
  return null;
}

/** Removes EXIF/XMP blocks (GPS, device details) from a JPEG. */
export function stripJpegMetadata(bytes: Buffer): Buffer {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return bytes;
  const parts: Buffer[] = [bytes.subarray(0, 2)];
  let i = 2;
  while (i + 4 <= bytes.length && bytes[i] === 0xff) {
    const marker = bytes[i + 1];
    if (marker === 0xda) break; // image data starts
    const length = bytes.readUInt16BE(i + 2);
    if (marker !== 0xe1) parts.push(bytes.subarray(i, i + 2 + length));
    i += 2 + length;
  }
  parts.push(bytes.subarray(i));
  return Buffer.concat(parts);
}

/**
 * Blanks the MP4 boxes that hold GPS position and device details. Boxes are
 * renamed and zeroed rather than removed, so the offsets inside the video stay valid.
 */
export function stripMp4Metadata(input: Buffer): Buffer {
  const bytes = Buffer.from(input);
  const walk = (start: number, end: number) => {
    let at = start;
    while (at + 8 <= end) {
      let size = bytes.readUInt32BE(at);
      let header = 8;
      if (size === 1 && at + 16 <= end) {
        size = Number(bytes.readBigUInt64BE(at + 8));
        header = 16;
      } else if (size === 0) size = end - at;
      if (size < header || at + size > end) return;
      const type = bytes.toString("latin1", at + 4, at + 8);
      if (type === "udta" || type === "meta" || type === "uuid") {
        bytes.write("free", at + 4, "latin1");
        bytes.fill(0, at + header, at + size);
      } else if (type === "moov" || type === "trak" || type === "mdia") {
        walk(at + header, at + size);
      }
      at += size;
    }
  };
  walk(0, bytes.length);
  return bytes;
}

function cloudinaryConfig() {
  const cloudName = process.env.CLOUDINARY_CLOUD_NAME;
  const apiKey = process.env.CLOUDINARY_API_KEY;
  const apiSecret = process.env.CLOUDINARY_API_SECRET;
  return cloudName && apiKey && apiSecret ? { cloudName, apiKey, apiSecret } : null;
}

/** Signed upload through Cloudinary's REST API. Returns the HTTPS address of the stored file. */
async function uploadToCloudinary(
  config: NonNullable<ReturnType<typeof cloudinaryConfig>>,
  bytes: Buffer,
  contentType: string,
): Promise<string> {
  const timestamp = String(Math.floor(Date.now() / 1000));
  // Every field except file, api_key and the URL parts must be signed, sorted by name.
  const signature = createHash("sha1").update(`timestamp=${timestamp}${config.apiSecret}`).digest("hex");
  const form = new FormData();
  form.set("file", new Blob([new Uint8Array(bytes)], { type: contentType }), "upload");
  form.set("api_key", config.apiKey);
  form.set("timestamp", timestamp);
  form.set("signature", signature);
  const kind = contentType.startsWith("video/") ? "video" : "image";
  try {
    const response = await fetch(`https://api.cloudinary.com/v1_1/${encodeURIComponent(config.cloudName)}/${kind}/upload`, {
      method: "POST",
      body: form,
      signal: AbortSignal.timeout(30_000),
    });
    const result = (await response.json()) as { secure_url?: string; error?: { message?: string } };
    if (response.ok && result.secure_url) return result.secure_url;
    console.error("cloudinary upload rejected", response.status, result.error?.message);
  } catch (error) {
    console.error("cloudinary upload failed", error);
  }
  throw new ServiceError("The file could not be stored. Please try again.");
}

/** A full database would stop sign-ins too, so uploads stop well before that. */
async function assertRoomFor(bytes: number) {
  const [{ total }] = await db.select({ total: sum(media.size) }).from(media).where(isNull(media.url));
  if (Number(total ?? 0) + bytes > MAX_STORED_MEDIA_BYTES) {
    throw new ServiceError("Photo storage is full. Please tell the administrator.");
  }
}

export async function saveMedia(file: File, ownerId: string): Promise<string> {
  if (file.size === 0) throw new ServiceError("Choose a photo or video first.");
  if (file.size > MAX_VIDEO_BYTES) throw new ServiceError("The file is too large (4 MB at most).");
  let bytes: Buffer = Buffer.from(await file.arrayBuffer());
  const contentType = detectType(bytes);
  if (!contentType) throw new ServiceError("Only JPG, PNG, WebP, MP4 and WebM files are allowed.");
  if (contentType.startsWith("image/") && bytes.length > MAX_IMAGE_BYTES) {
    throw new ServiceError("The photo is too large (3 MB at most).");
  }
  // The browser turns every photo into JPEG, the one format whose metadata we can strip here.
  if (contentType.startsWith("image/") && contentType !== "image/jpeg") {
    throw new ServiceError("That photo could not be prepared. Please use a JPG photo.");
  }
  if (contentType === "image/jpeg") bytes = stripJpegMetadata(bytes);
  if (contentType === "video/mp4") bytes = stripMp4Metadata(bytes);
  return withinLimit(
    `upload:${ownerId}`,
    MAX_UPLOADS_PER_DAY,
    () => db.$count(media, and(eq(media.ownerId, ownerId), gte(media.createdAt, new Date(Date.now() - 86400_000)))),
    "You have reached today's upload limit.",
    async () => {
      const config = cloudinaryConfig();
      if (!config) await assertRoomFor(bytes.length);
      const stored = config ? { url: await uploadToCloudinary(config, bytes, contentType) } : { data: bytes };
      const [row] = await db.insert(media).values({ ownerId, contentType, size: bytes.length, ...stored }).returning({ id: media.id });
      return row.id;
    },
  );
}
