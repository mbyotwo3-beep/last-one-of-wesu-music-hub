import { signUploadUrl, type MediaBucketName } from "@/lib/media.functions";
import { variantWidthsForBucket } from "@/lib/image-variants";

/**
 * Upload a File straight to Cloudflare R2 or Supabase storage using a short-lived presigned PUT
 * URL minted by the server, and return the stored path.
 * Path layout: <folder>/<timestamp>-<safe-name> (defaults to user_id folder)
 *
 * Images: main object capped (1024 covers / 1920 hero) as WebP, plus small
 * WebP variants beside it (<path>.w400.webp / .w800.webp / hero .w1600.webp)
 * so shelves/hero never download multi-MB originals again (PageSpeed 23 Dec:
 * 73 MB of covers, a 7 MB .bmp twice). Variant failure never fails the
 * upload — the signer falls back to the original until backfill.
 */
async function putSigned(url: string, file: File, isAudio: boolean, onProgress?: (n: number) => void) {
  return new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url);
    xhr.timeout = 10 * 60 * 1000;
    if (file.type) xhr.setRequestHeader("content-type", file.type);
    if (!isAudio) xhr.setRequestHeader("cache-control", "public, max-age=31536000, immutable");
    if (xhr.upload && onProgress) {
      xhr.upload.onprogress = (event) => {
        if (event.lengthComputable && event.total > 0) {
          onProgress(Math.min(99, Math.round((event.loaded / event.total) * 100)));
        }
      };
    }
    xhr.onload = () =>
      xhr.status >= 200 && xhr.status < 300
        ? resolve()
        : reject(new Error(`Upload failed (${xhr.status} ${xhr.statusText || ""}). Please try again.`));
    xhr.onerror = () => reject(new Error("Network error during file upload. Please check your connection and try again."));
    xhr.ontimeout = () => reject(new Error("Upload timed out. Please try again."));
    xhr.onabort = () => reject(new Error("Upload was cancelled."));
    xhr.send(file);
  });
}

async function encodeWebp(bmp: ImageBitmap, maxDim: number, quality: number): Promise<Blob | null> {
  const scale = Math.min(1, maxDim / Math.max(bmp.width, bmp.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bmp.width * scale));
  canvas.height = Math.max(1, Math.round(bmp.height * scale));
  canvas.getContext("2d")?.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  return new Promise<Blob | null>((r) => canvas.toBlob(r, "image/webp", quality));
}

export async function uploadFileToBucket(
  bucket: MediaBucketName,
  folder: string,
  file: File,
  onProgress?: (percent: number) => void,
): Promise<string> {
  const isAudio = bucket === "song-audio";
  const maxBytes = isAudio ? 100 * 1024 * 1024 : 10 * 1024 * 1024;
  if (file.size > maxBytes) {
    throw new Error(
      `File is too large (${(file.size / 1048576).toFixed(1)}MB). Maximum is ${maxBytes / 1048576}MB.`,
    );
  }
  const variantBlobs: { width: number; blob: Blob }[] = [];
  if (!isAudio && file.type.startsWith("image/") && file.type !== "image/gif" && file.type !== "image/svg+xml") {
    try {
      const bmp = await createImageBitmap(file);
      const mainCap = bucket === "hero-images" ? 1920 : 1024;
      // Always re-encode bmp/png/tiff and anything heavy: a 7 MB .bmp cover
      // must never reach R2 as the served object again.
      const heavyType = /bmp|png|tiff/i.test(file.type);
      if (Math.max(bmp.width, bmp.height) > mainCap || file.size > 120 * 1024 || heavyType) {
        const blob = await encodeWebp(bmp, mainCap, 0.82);
        if (blob && (blob.size < file.size || heavyType)) {
          file = new File([blob], file.name.replace(/\.[^.]+$/, "") + ".webp", { type: "image/webp" });
        }
      }
      for (const width of variantWidthsForBucket(bucket)) {
        if (bmp.width <= width && width > 400) continue;
        const blob = await encodeWebp(bmp, width, 0.8);
        if (blob) variantBlobs.push({ width, blob });
      }
      bmp.close();
    } catch {
      /* keep original on any decode failure */
    }
  }
  const { url, path } = await signUploadUrl({ data: { bucket, filename: file.name, folder } });
  await putSigned(url, file, isAudio, onProgress);
  // Best-effort variants beside the original.
  await Promise.allSettled(
    variantBlobs.map(async ({ width, blob }) => {
      const signed = await signUploadUrl({
        data: { bucket, filename: `variant.w${width}.webp`, folder, variantOf: path, variantWidth: width },
      });
      await putSigned(signed.url, new File([blob], `variant.w${width}.webp`, { type: "image/webp" }), false);
    }),
  );
  if (onProgress) onProgress(100);
  return path;
}
