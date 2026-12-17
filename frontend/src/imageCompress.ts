export interface CompressedImageResult {
  file: File;
  originalBytes: number;
  compressedBytes: number;
  wasCompressed: boolean;
}

export function formatFileSize(bytes?: number | null): string {
  if (!bytes || bytes <= 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${Math.round(kb)} KB`;
  return `${(kb / 1024).toFixed(1)} MB`;
}

/**
 * Compresses image files on the client via an offscreen canvas so photos,
 * avatars and ID proofs upload rapidly and stay lightweight (~30–180 KB).
 * Non-image files (e.g. PDFs) pass straight through untouched.
 */
export async function compressImageFile(
  file: File,
  {
    maxDimension = 1280,
    quality = 0.8,
    minBytesToCompress = 35 * 1024,
  }: {
    maxDimension?: number;
    quality?: number;
    minBytesToCompress?: number;
  } = {},
): Promise<CompressedImageResult> {
  const originalBytes = file.size;
  if (!file.type.startsWith("image/") || file.type === "image/gif" || originalBytes <= minBytesToCompress) {
    return {
      file,
      originalBytes,
      compressedBytes: originalBytes,
      wasCompressed: false,
    };
  }

  try {
    const bitmap = await createImageBitmap(file);
    const { width, height } = bitmap;
    const scale = Math.min(1, maxDimension / Math.max(width, height));
    const targetW = Math.max(1, Math.round(width * scale));
    const targetH = Math.max(1, Math.round(height * scale));

    const canvas = document.createElement("canvas");
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      bitmap.close();
      return { file, originalBytes, compressedBytes: originalBytes, wasCompressed: false };
    }

    // Fill white background so transparent PNGs flatten cleanly into lightweight JPEGs.
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, targetW, targetH);
    ctx.drawImage(bitmap, 0, 0, targetW, targetH);
    bitmap.close();

    const encode = (q: number) =>
      new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", q));

    let blob = await encode(quality);
    if (blob && blob.size > 220 * 1024 && quality > 0.65) {
      const tighter = await encode(0.66);
      if (tighter && tighter.size < blob.size) blob = tighter;
    }

    if (!blob || (scale === 1 && blob.size >= originalBytes)) {
      return { file, originalBytes, compressedBytes: originalBytes, wasCompressed: false };
    }

    const baseName = file.name.replace(/\.[^.]+$/, "") || "image";
    const compressedFile = new File([blob], `${baseName}.jpg`, {
      type: "image/jpeg",
      lastModified: file.lastModified,
    });

    return {
      file: compressedFile,
      originalBytes,
      compressedBytes: compressedFile.size,
      wasCompressed: true,
    };
  } catch {
    return { file, originalBytes, compressedBytes: originalBytes, wasCompressed: false };
  }
}
