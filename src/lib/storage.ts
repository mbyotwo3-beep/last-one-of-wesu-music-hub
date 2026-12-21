import { signUploadUrl, type MediaBucketName } from "@/lib/media.functions";

/**
 * Upload a File straight to Cloudflare R2 or Supabase storage using a short-lived presigned PUT
 * URL minted by the server, and return the stored path.
 * Path layout: <folder>/<timestamp>-<safe-name> (defaults to user_id folder)
 */
export async function uploadFileToBucket(
  bucket: MediaBucketName,
  folder: string,
  file: File,
  onProgress?: (percent: number) => void,
): Promise<string> {
  // Client-side caps: fail fast before requesting a signed URL.
  const isAudio = bucket === "song-audio";
  const maxBytes = isAudio ? 100 * 1024 * 1024 : 10 * 1024 * 1024;
  if (file.size > maxBytes) {
    throw new Error(
      `File is too large (${(file.size / 1048576).toFixed(1)}MB). Maximum is ${maxBytes / 1048576}MB.`,
    );
  }
  // Covers: resize to max 1024px WebP at ingest (Spotify-style ladder start).
  // Originals were 290KB-3.26MB; a 1024 WebP is typically 40-120KB.
  if (!isAudio && file.type.startsWith("image/") && file.type !== "image/gif") {
    try {
      const bmp = await createImageBitmap(file);
      const scale = Math.min(1, 1024 / Math.max(bmp.width, bmp.height));
      if (scale < 1 || file.size > 200 * 1024) {
        const canvas = document.createElement("canvas");
        canvas.width = Math.round(bmp.width * scale);
        canvas.height = Math.round(bmp.height * scale);
        canvas.getContext("2d")?.drawImage(bmp, 0, 0, canvas.width, canvas.height);
        const blob = await new Promise<Blob | null>((r) =>
          canvas.toBlob(r, "image/webp", 0.82),
        );
        if (blob && blob.size < file.size) {
          file = new File([blob], file.name.replace(/\.[^.]+$/, "") + ".webp", {
            type: "image/webp",
          });
        }
      }
      bmp.close();
    } catch {
      /* keep original on any decode failure */
    }
  }
  const { url, path } = await signUploadUrl({
    data: { bucket, filename: file.name, folder },
  });

  return new Promise<string>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url);
    // 10-minute timeout so ontimeout can actually fire on stalled uploads.
    xhr.timeout = 10 * 60 * 1000;

    if (file.type) {
      xhr.setRequestHeader("content-type", file.type);
    }
    if (!isAudio) xhr.setRequestHeader("cache-control", "public, max-age=31536000, immutable");

    if (xhr.upload && onProgress) {
      xhr.upload.onprogress = (event) => {
        if (event.lengthComputable && event.total > 0) {
          const percent = Math.min(99, Math.round((event.loaded / event.total) * 100));
          onProgress(percent);
        }
      };
    }

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        if (onProgress) onProgress(100);
        resolve(path);
      } else {
        reject(
          new Error(`Upload failed (${xhr.status} ${xhr.statusText || ""}). Please try again.`),
        );
      }
    };

    xhr.onerror = () => {
      reject(
        new Error("Network error during file upload. Please check your connection and try again."),
      );
    };

    xhr.ontimeout = () => {
      reject(new Error("Upload timed out. Please try again."));
    };

    xhr.onabort = () => {
      reject(new Error("Upload was cancelled."));
    };

    xhr.send(file);
  });
}
