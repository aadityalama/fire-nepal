import sharp from "sharp";
import {
  PROFILE_AVATAR_ALLOWED_MIME_SET,
  PROFILE_AVATAR_MAX_BYTES,
  PROFILE_AVATAR_MAX_DECODE_EDGE_PX,
  PROFILE_AVATAR_MAX_EDGE_PX,
  PROFILE_AVATAR_MAX_INPUT_PIXELS,
  PROFILE_AVATAR_OPTIMIZED_MAX_BYTES,
  PROFILE_AVATAR_OUTPUT_MIME,
  PROFILE_AVATAR_TARGET_MAX_BYTES,
  PROFILE_AVATAR_TARGET_MIN_BYTES,
} from "@/lib/profile-avatar";

export type ValidatedOptimizedAvatar = {
  bytes: Buffer;
  contentType: typeof PROFILE_AVATAR_OUTPUT_MIME;
  width: number;
  height: number;
  size: number;
};

const WEBP_SIG = Buffer.from([0x52, 0x49, 0x46, 0x46]); // RIFF....WEBP
const JPEG_SIG = Buffer.from([0xff, 0xd8, 0xff]);
const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function sniffAllowedImage(buf: Buffer): "image/jpeg" | "image/png" | "image/webp" | null {
  if (buf.length >= 3 && buf.subarray(0, 3).equals(JPEG_SIG)) return "image/jpeg";
  if (buf.length >= 8 && buf.subarray(0, 8).equals(PNG_SIG)) return "image/png";
  if (
    buf.length >= 12 &&
    buf.subarray(0, 4).equals(WEBP_SIG) &&
    buf.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return "image/webp";
  }
  return null;
}

/**
 * Validate + normalize an uploaded profile photo for Storage.
 * Protects against MIME spoofing, oversized rasters, and decompression bombs.
 * Always emits WebP ≤ PROFILE_AVATAR_OPTIMIZED_MAX_BYTES, fit inside 512×512.
 */
export async function validateAndOptimizeProfileAvatarUpload(
  input: Buffer,
  declaredMime: string,
): Promise<{ ok: true; avatar: ValidatedOptimizedAvatar } | { ok: false; error: string; status: number }> {
  if (!PROFILE_AVATAR_ALLOWED_MIME_SET.has(declaredMime)) {
    return { ok: false, error: "Use JPG, PNG, or WEBP.", status: 400 };
  }
  if (input.length <= 0 || input.length > PROFILE_AVATAR_MAX_BYTES) {
    return { ok: false, error: "Max file size is 5MB.", status: 400 };
  }

  const sniffed = sniffAllowedImage(input);
  if (!sniffed) {
    return { ok: false, error: "File is not a valid JPG, PNG, or WEBP image.", status: 400 };
  }

  let meta: sharp.Metadata;
  try {
    // limitInputPixels mitigates decompression bombs inside libvips.
    meta = await sharp(input, {
      failOn: "error",
      limitInputPixels: PROFILE_AVATAR_MAX_INPUT_PIXELS,
    }).metadata();
  } catch {
    return { ok: false, error: "Could not decode this image. It may be damaged or unsupported.", status: 400 };
  }

  const width = meta.width ?? 0;
  const height = meta.height ?? 0;
  if (width < 1 || height < 1) {
    return { ok: false, error: "Could not read image dimensions.", status: 400 };
  }
  if (width > PROFILE_AVATAR_MAX_DECODE_EDGE_PX || height > PROFILE_AVATAR_MAX_DECODE_EDGE_PX) {
    return { ok: false, error: "Image resolution is too large.", status: 400 };
  }
  if (width * height > PROFILE_AVATAR_MAX_INPUT_PIXELS) {
    return { ok: false, error: "Image is too complex to process safely.", status: 400 };
  }

  const qualities = [82, 74, 64, 54, 44, 36, 28];
  const edgeSteps = [PROFILE_AVATAR_MAX_EDGE_PX, 448, 384, 320, 256];

  let best: ValidatedOptimizedAvatar | null = null;

  for (const maxEdge of edgeSteps) {
    for (const quality of qualities) {
      try {
        const pipeline = sharp(input, {
          failOn: "error",
          limitInputPixels: PROFILE_AVATAR_MAX_INPUT_PIXELS,
        })
          .rotate() // honor EXIF orientation
          .resize({
            width: maxEdge,
            height: maxEdge,
            fit: "inside",
            withoutEnlargement: true,
          })
          .webp({
            quality,
            alphaQuality: Math.min(100, quality + 8),
            effort: 4,
          });

        const { data, info } = await pipeline.toBuffer({ resolveWithObject: true });
        if (data.length <= 0 || data.length > PROFILE_AVATAR_OPTIMIZED_MAX_BYTES) continue;
        if ((info.width ?? 0) > PROFILE_AVATAR_MAX_EDGE_PX || (info.height ?? 0) > PROFILE_AVATAR_MAX_EDGE_PX) {
          continue;
        }

        const candidate: ValidatedOptimizedAvatar = {
          bytes: data,
          contentType: PROFILE_AVATAR_OUTPUT_MIME,
          width: info.width ?? 0,
          height: info.height ?? 0,
          size: data.length,
        };

        if (
          data.length >= PROFILE_AVATAR_TARGET_MIN_BYTES &&
          data.length <= PROFILE_AVATAR_TARGET_MAX_BYTES
        ) {
          return { ok: true, avatar: candidate };
        }

        // Prefer highest-quality under hard max (largest bytes), not the most compressed.
        if (!best || data.length > best.size) {
          best = candidate;
        }
        if (data.length >= PROFILE_AVATAR_TARGET_MIN_BYTES && data.length <= PROFILE_AVATAR_TARGET_MAX_BYTES) {
          return { ok: true, avatar: candidate };
        }
      } catch {
        /* try next quality / edge */
      }
    }
    if (best && best.size < PROFILE_AVATAR_TARGET_MIN_BYTES) break;
    if (best && best.size <= PROFILE_AVATAR_TARGET_MAX_BYTES) break;
  }

  if (!best) {
    return {
      ok: false,
      error: "Could not compress this photo under 200KB. Try a different image.",
      status: 400,
    };
  }

  return { ok: true, avatar: best };
}
