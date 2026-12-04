"use client";

/**
 * Browser-side profile avatar optimizer.
 * Resizes to fit within 512×512 (aspect preserved), encodes adaptive WebP
 * targeting 50–150KB (hard max 200KB). Never touches Auth metadata/cookies.
 */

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

export type OptimizeAvatarResult = {
  dataUrl: string;
  file: File;
  width: number;
  height: number;
  bytes: number;
  originalBytes: number;
};

export class AvatarOptimizeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AvatarOptimizeError";
  }
}

function approxBytesFromDataUrl(dataUrl: string): number {
  const i = dataUrl.indexOf(",");
  if (i < 0) return 0;
  const b64 = dataUrl.slice(i + 1);
  const padding = b64.endsWith("==") ? 2 : b64.endsWith("=") ? 1 : 0;
  return Math.max(0, Math.floor((b64.length * 3) / 4) - padding);
}

function fitInside(width: number, height: number, maxEdge: number): { width: number; height: number } {
  if (width <= 0 || height <= 0) return { width: 1, height: 1 };
  const scale = Math.min(1, maxEdge / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

async function loadBitmap(file: File): Promise<ImageBitmap> {
  try {
    // Prefer createImageBitmap so EXIF orientation is applied when supported.
    return await createImageBitmap(file, { imageOrientation: "from-image" } as ImageBitmapOptions);
  } catch {
    const url = URL.createObjectURL(file);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new AvatarOptimizeError("Could not read this image. Try JPG, PNG, or WEBP."));
        el.src = url;
      });
      if (img.naturalWidth > PROFILE_AVATAR_MAX_DECODE_EDGE_PX || img.naturalHeight > PROFILE_AVATAR_MAX_DECODE_EDGE_PX) {
        throw new AvatarOptimizeError("Image resolution is too large. Choose a smaller photo.");
      }
      if (img.naturalWidth * img.naturalHeight > PROFILE_AVATAR_MAX_INPUT_PIXELS) {
        throw new AvatarOptimizeError("Image is too complex to process safely. Choose a smaller photo.");
      }
      return await createImageBitmap(img);
    } finally {
      URL.revokeObjectURL(url);
    }
  }
}

function canvasToBlob(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), type, quality);
  });
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new AvatarOptimizeError("Could not prepare the optimized photo."));
    reader.readAsDataURL(blob);
  });
}

/**
 * Optimize a picked profile photo for preview, sessionStorage, and Storage upload.
 */
export async function optimizeProfileAvatarFile(file: File): Promise<OptimizeAvatarResult> {
  if (!PROFILE_AVATAR_ALLOWED_MIME_SET.has(file.type)) {
    throw new AvatarOptimizeError("Use JPG, PNG, or WEBP.");
  }
  if (file.size <= 0 || file.size > PROFILE_AVATAR_MAX_BYTES) {
    throw new AvatarOptimizeError("Max file size is 5MB.");
  }

  const bitmap = await loadBitmap(file);
  try {
    if (bitmap.width > PROFILE_AVATAR_MAX_DECODE_EDGE_PX || bitmap.height > PROFILE_AVATAR_MAX_DECODE_EDGE_PX) {
      throw new AvatarOptimizeError("Image resolution is too large. Choose a smaller photo.");
    }
    if (bitmap.width * bitmap.height > PROFILE_AVATAR_MAX_INPUT_PIXELS) {
      throw new AvatarOptimizeError("Image is too complex to process safely. Choose a smaller photo.");
    }

    const qualities = [0.84, 0.74, 0.64, 0.54, 0.44, 0.36, 0.28];
    const edgeSteps = [
      PROFILE_AVATAR_MAX_EDGE_PX,
      448,
      384,
      320,
      256,
    ];

    let bestUnderCap: { blob: Blob; width: number; height: number } | null = null;
    let bestInBand: { blob: Blob; width: number; height: number } | null = null;

    for (const maxEdge of edgeSteps) {
      const { width, height } = fitInside(bitmap.width, bitmap.height, maxEdge);
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d", { alpha: true });
      if (!ctx) throw new AvatarOptimizeError("Could not process this photo in your browser.");
      ctx.clearRect(0, 0, width, height);
      ctx.drawImage(bitmap, 0, 0, width, height);

      for (const quality of qualities) {
        const blob = await canvasToBlob(canvas, PROFILE_AVATAR_OUTPUT_MIME, quality);
        if (!blob || blob.size <= 0) continue;
        if (blob.size > PROFILE_AVATAR_OPTIMIZED_MAX_BYTES) continue;

        // Prefer the highest-quality candidate under the hard max (largest bytes).
        if (!bestUnderCap || blob.size > bestUnderCap.blob.size) {
          bestUnderCap = { blob, width, height };
        }
        if (
          blob.size >= PROFILE_AVATAR_TARGET_MIN_BYTES &&
          blob.size <= PROFILE_AVATAR_TARGET_MAX_BYTES
        ) {
          bestInBand = { blob, width, height };
          break;
        }
      }
      // Solid/simple images may stay <50KB even at max quality — keep high-quality under-cap.
      if (bestInBand || (bestUnderCap && bestUnderCap.blob.size < PROFILE_AVATAR_TARGET_MIN_BYTES)) break;
    }

    const chosen = bestInBand ?? bestUnderCap;
    if (!chosen) {
      throw new AvatarOptimizeError(
        "Could not compress this photo under 200KB. Try a simpler image or a different format.",
      );
    }

    const dataUrl = await blobToDataUrl(chosen.blob);
    if (approxBytesFromDataUrl(dataUrl) > PROFILE_AVATAR_OPTIMIZED_MAX_BYTES * 1.05) {
      throw new AvatarOptimizeError("Optimized photo is still too large. Try another image.");
    }

    const outFile = new File([chosen.blob], "avatar.webp", { type: PROFILE_AVATAR_OUTPUT_MIME });
    return {
      dataUrl,
      file: outFile,
      width: chosen.width,
      height: chosen.height,
      bytes: chosen.blob.size,
      originalBytes: file.size,
    };
  } finally {
    bitmap.close();
  }
}
